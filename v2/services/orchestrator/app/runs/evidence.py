"""Evidence of a run (ADR 0011): what the window that claimed it saw its coding agent do.

The gateway has checked who sends it, taken out secrets and cut what was too long. Here it gets its place in the log of
the run. Long content is an artifact of its own, which the sweeper deletes at its end date.
"""

import hashlib
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import delete, exists, func, insert, select, text, update
from sqlalchemy.dialects.postgresql import insert as upsert
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from app.db.tables import run_artifacts, run_changes, run_events
from app.diagnosis.store import delete_debug_content
from app.errors import HttpError, conflict, not_found
from app.runs.store import ENDED, find_run, next_seq

DELETED = "evidence.deleted"
"""The event that stays when a person deleted the evidence of a run."""
GRACE = timedelta(hours=1)
"""How long after its end a run takes evidence, for what a window could not send in time."""
EXPIRED_AT_ONCE = 500


@dataclass(frozen=True)
class Content:
    kind: str
    text: str
    truncated: bool


@dataclass(frozen=True)
class Evidence:
    id: str
    """Made by the sender. The same id counts once in a run."""
    at: datetime
    type: str
    step_id: str | None = None
    agent_name: str | None = None
    tool: str | None = None
    path: str | None = None
    summary: str | None = None
    data: dict[str, Any] = field(default_factory=dict)
    content: Content | None = None


async def lock_for_evidence(connection: AsyncConnection, user_id: str, run_id: str, client_id: str) -> datetime:
    """Locks the run when this user and window may add to what is known of it, and gives the time."""
    run = await find_run(connection, run_id, lock=True)
    if run is None:
        raise not_found("There is no such run.")
    if str(run["user_id"]) != user_id:
        raise HttpError(403, "forbidden", "This run was started by someone else.")
    if run["claimed_at"] is None:
        raise conflict("not_claimed", "Claim the run first.")
    if run["client_id"] != client_id:
        raise conflict("other_window", "This run is for another VS Code window.")
    now: datetime = (await connection.execute(select(func.now()))).scalar_one()
    if run["status"] in ENDED and run["finished_at"] < now - GRACE:
        raise conflict("run_ended", f"This run is already {run['status']}.")
    if await was_deleted(connection, run_id):
        raise conflict("evidence_deleted", "The evidence of this run was deleted. It takes no more.")
    return now


async def lock_for_ci(connection: AsyncConnection, run_id: str) -> datetime:
    """Locks the run for a test report from CI, and gives the time."""
    if await find_run(connection, run_id, lock=True) is None:
        raise not_found("There is no such run.")
    if await was_deleted(connection, run_id):
        raise conflict("evidence_deleted", "The evidence of this run was deleted. It takes no more.")
    now: datetime = (await connection.execute(select(func.now()))).scalar_one()
    return now


async def add_evidence(
    engine: AsyncEngine, user_id: str, run_id: str, client_id: str, keep_days: int, items: list[Evidence]
) -> int:
    """Adds what is new to the log of the run, in the order given, and says how much that was."""
    async with engine.begin() as connection:
        now = await lock_for_evidence(connection, user_id, run_id, client_id)
        query = select(run_events.c.evidence_id).where(
            run_events.c.run_id == run_id, run_events.c.evidence_id.in_([item.id for item in items])
        )
        known = set((await connection.execute(query)).scalars())
        new: list[Evidence] = []
        for item in items:
            if item.id not in known:
                known.add(item.id)
                new.append(item)
        if not new:
            return 0
        first = await next_seq(connection, run_id)
        events: list[dict[str, Any]] = []
        artifacts: list[dict[str, Any]] = []
        for seq, item in enumerate(new, first):
            data = item.data
            if item.content:
                artifact = _artifact(run_id, seq, item.content, now + timedelta(days=keep_days))
                artifacts.append(artifact)
                about = {"status": "kept", "artifactId": artifact["id"]}
                data = {**data, "content": {**about, "kind": item.content.kind, "truncated": item.content.truncated}}
            events.append(_event(run_id, seq, item, data))
        await connection.execute(insert(run_events), events)
        if artifacts:
            await connection.execute(insert(run_artifacts), artifacts)
        return len(new)


async def save_changes(
    engine: AsyncEngine, user_id: str, run_id: str, client_id: str, keep_days: int, changes: dict[str, Any]
) -> None:
    """Keeps what the run changed, in place of what was reported before. Only the patch has an end date."""
    async with engine.begin() as connection:
        now = await lock_for_evidence(connection, user_id, run_id, client_id)
        expires_at = now + timedelta(days=keep_days) if changes["patch"] is not None else None
        values = {**changes, "patch_expires_at": expires_at, "updated_at": now}
        statement = upsert(run_changes).values(run_id=run_id, **values)
        await connection.execute(statement.on_conflict_do_update(index_elements=["run_id"], set_=values))


async def delete_evidence(engine: AsyncEngine, run_id: str) -> bool:
    """Deletes what was captured of a run, and leaves an event that says so. Gives False when that was done before."""
    async with engine.begin() as connection:
        if await find_run(connection, run_id, lock=True) is None:
            raise not_found("There is no such run.")
        if await was_deleted(connection, run_id):
            return False
        seq = await next_seq(connection, run_id)
        # The artifacts first, as the sweeper does. In another order, the two could wait for each other.
        await connection.execute(delete(run_artifacts).where(run_artifacts.c.run_id == run_id))
        await connection.execute(
            delete(run_events).where(run_events.c.run_id == run_id, run_events.c.evidence_id.is_not(None))
        )
        await connection.execute(delete(run_changes).where(run_changes.c.run_id == run_id))
        await delete_debug_content(connection, run_id)
        event = {"run_id": run_id, "seq": seq, "at": func.now(), "type": DELETED}
        await connection.execute(insert(run_events).values(event))
        return True


async def expire_artifacts(connection: AsyncConnection) -> int:
    """Deletes content past its end date, some at a time. The events stay, and say that their content is gone."""
    statement = text("""
        WITH old AS (
            SELECT id FROM run_artifacts WHERE expires_at < now()
            ORDER BY expires_at LIMIT :limit FOR UPDATE SKIP LOCKED
        ), gone AS (
            DELETE FROM run_artifacts USING old WHERE run_artifacts.id = old.id
            RETURNING run_artifacts.run_id, run_artifacts.seq
        )
        UPDATE run_events SET data = jsonb_set(run_events.data, '{content,status}', '"expired"')
        FROM gone WHERE run_events.run_id = gone.run_id AND run_events.seq = gone.seq
    """)
    return (await connection.execute(statement, {"limit": EXPIRED_AT_ONCE})).rowcount


async def expire_patches(connection: AsyncConnection) -> int:
    """Deletes patches past their end date. What was changed stays, with the date."""
    old = (
        select(run_changes.c.run_id)
        .where(run_changes.c.patch.is_not(None), run_changes.c.patch_expires_at < func.now())
        .order_by(run_changes.c.patch_expires_at)
        .limit(EXPIRED_AT_ONCE)
        .with_for_update(skip_locked=True)
    )
    statement = update(run_changes).where(run_changes.c.run_id.in_(old)).values(patch=None)
    return (await connection.execute(statement)).rowcount


async def was_deleted(connection: AsyncConnection, run_id: str) -> bool:
    query = select(exists().where(run_events.c.run_id == run_id, run_events.c.type == DELETED))
    return bool((await connection.execute(query)).scalar_one())


def _event(run_id: str, seq: int, item: Evidence, data: dict[str, Any]) -> dict[str, Any]:
    return {
        "run_id": run_id,
        "seq": seq,
        "at": item.at,
        "type": item.type,
        "step_id": item.step_id,
        "agent_name": item.agent_name,
        "tool": item.tool,
        "path": item.path,
        "summary": item.summary,
        "data": data,
        "evidence_id": item.id,
    }


def _artifact(run_id: str, seq: int, content: Content, expires_at: datetime) -> dict[str, Any]:
    raw = content.text.encode()
    return {
        "id": str(uuid.uuid4()),
        "run_id": run_id,
        "seq": seq,
        "kind": content.kind,
        "content": content.text,
        "size": len(raw),
        "hash": hashlib.sha256(raw).hexdigest(),
        "truncated": content.truncated,
        "expires_at": expires_at,
    }
