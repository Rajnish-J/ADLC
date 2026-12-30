"""The run tables: the history of a run, which stays when its checkpoints are gone.

Every change locks the row of the run first and leaves a run that has ended alone. So a run ends only once, whoever
tries, and its events are numbered without gaps.
"""

from collections.abc import Collection
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Literal

from sqlalchemy import RowMapping, case, func, insert, select, text, update
from sqlalchemy.dialects.postgresql import insert as upsert
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import agents, project_agents, run_events, run_steps, runs, step_assignments, story_activity
from app.runs.notify import Change
from app.workflows.state import RunState, Step

RunStatus = Literal[
    "requested", "queued", "running", "awaiting_approval", "completed", "failed", "cancelled", "expired"
]
ENDED: frozenset[str] = frozenset({"completed", "failed", "cancelled", "expired"})
OPEN_ASSIGNMENTS: tuple[str, ...] = ("pending", "delivered")
"""A step that a harness has still to do."""
UNCLAIMED: frozenset[str] = frozenset({"requested", "queued"})
ACTIVE: frozenset[str] = frozenset({"running", "awaiting_approval"})
REQUEST_TTL = timedelta(minutes=2)
"""How long a run waits for a VS Code window to pick it up."""
RETRY_TTL = timedelta(minutes=15)
"""The same for a run that tries again. The window makes a folder first, which a person then has to open and trust."""


@dataclass(frozen=True)
class End:
    """How a run ends."""

    status: Literal["completed", "failed", "cancelled", "expired"]
    error: str | None = None
    actor_id: str | None = None
    """Who ended it. None when the platform did."""
    broken_steps: Collection[str] | None = None
    """The unfinished steps that broke when their process died. The other unfinished steps were skipped."""


async def find_run(connection: AsyncConnection, run_id: str, *, lock: bool = False) -> RowMapping | None:
    """A run that this service drives. Locked, nobody else changes it until the transaction ends."""
    query = select(runs).where(runs.c.id == run_id, runs.c.driver == "orchestrator")
    return (await connection.execute(query.with_for_update() if lock else query)).mappings().one_or_none()


async def is_stale(connection: AsyncConnection, run: RowMapping) -> bool:
    """Whether a request is too old to be picked up, by the clock of the database."""
    now: datetime = (await connection.execute(select(func.now()))).scalar_one()
    created_at: datetime = run["created_at"]
    return created_at < now - (RETRY_TTL if run["from_step_id"] else REQUEST_TTL)


async def stale_requests(connection: AsyncConnection) -> list[str]:
    query = select(runs.c.id).where(
        runs.c.driver == "orchestrator",
        runs.c.status.in_(UNCLAIMED),
        runs.c.created_at < func.now() - case((runs.c.from_step_id.is_not(None), RETRY_TTL), else_=REQUEST_TTL),
    )
    return list((await connection.execute(query)).scalars())


async def active_runs(connection: AsyncConnection) -> list[str]:
    query = select(runs.c.id).where(runs.c.driver == "orchestrator", runs.c.status.in_(ACTIVE))
    return list((await connection.execute(query)).scalars())


async def leftover_threads(connection: AsyncConnection) -> list[str]:
    """The runs that have checkpoints although they have ended or are deleted."""
    query = text("""
        SELECT thread_id FROM (
            SELECT thread_id FROM orchestrator.checkpoints
            UNION SELECT thread_id FROM orchestrator.checkpoint_writes
            UNION SELECT thread_id FROM orchestrator.checkpoint_blobs
        ) AS threads
        WHERE NOT EXISTS (
            SELECT FROM public.runs
            WHERE runs.id::text = threads.thread_id AND runs.status IN ('running', 'awaiting_approval')
        )
    """)
    return list((await connection.execute(query)).scalars())


async def add_activity(
    connection: AsyncConnection,
    story_id: str | None,
    kind: Literal["run_started", "run_finished"],
    actor_id: str | None,
    data: dict[str, Any],
) -> None:
    """What the team sees on the story. A run without a story has nobody to show it to."""
    if story_id is not None:
        values = {"story_id": story_id, "kind": kind, "actor_id": actor_id, "data": data}
        await connection.execute(insert(story_activity).values(values))


async def save_progress(
    connection: AsyncConnection,
    run_id: str,
    state: RunState,
    *,
    waiting: tuple[Literal["running", "awaiting_approval"], dict[str, Any] | None] | None = None,
) -> list[Change] | None:
    """Saves the steps of a run and, once it waits, its status and the question for a person.

    Gives what changed, or None when the run has ended. Saving the same twice changes nothing.
    """
    run = await find_run(connection, run_id, lock=True)
    if run is None or run["status"] in ENDED:
        return None
    changes = await _save_steps(connection, run, state)
    new: dict[str, Any] = {
        "tokens_in": sum(step["tokensIn"] or 0 for step in state["steps"]),
        "tokens_out": sum(step["tokensOut"] or 0 for step in state["steps"]),
    }
    if waiting:
        status, question = waiting
        new |= {"status": status, "pending_approval": question}
        if question and question != run["pending_approval"]:
            event = _event("approval.requested", question["stepId"], question["question"], kind=question["kind"])
            await _add_events(connection, run_id, [event])
        if status != run["status"] or (question and question != run["pending_approval"]):
            changes.append(Change(run_id, status))
    if changes or any(run[name] != value for name, value in new.items()):
        await connection.execute(update(runs).where(runs.c.id == run_id).values(**new, updated_at=func.now()))
    return changes


async def end_run(
    connection: AsyncConnection,
    run_id: str,
    end: End,
    state: RunState | None = None,
    *,
    only_from: Collection[str] | None = None,
) -> list[Change] | None:
    """Ends a run. Gives None, and changes nothing, when it has ended already or is not in one of `only_from`."""
    run = await find_run(connection, run_id, lock=True)
    if run is None or run["status"] in ENDED or (only_from is not None and run["status"] not in only_from):
        return None
    changes: list[Change] = []
    if state is not None:
        changes = await save_progress(connection, run_id, state) or []
    changes += await _close_steps(connection, run_id, end)
    await connection.execute(
        update(step_assignments)
        .where(step_assignments.c.run_id == run_id, step_assignments.c.status.in_(OPEN_ASSIGNMENTS))
        .values(status="cancelled")
    )
    await connection.execute(
        update(runs)
        .where(runs.c.id == run_id)
        .values(
            status=end.status,
            error=end.error,
            pending_approval=None,
            finished_at=func.now(),
            updated_at=func.now(),
        )
    )
    data = {"runId": run_id, "workflowName": run["workflow_name"], "status": end.status}
    await add_activity(connection, run["story_id"], "run_finished", end.actor_id, data)
    return [*changes, Change(run_id, end.status)]


def _time(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def _step_row(run_id: str, step: Step) -> dict[str, Any]:
    return {
        "run_id": run_id,
        "step_id": step["stepId"],
        "seq": step["seq"],
        "node_id": step["nodeId"],
        "kind": step["kind"],
        "label": step["label"],
        "status": step["status"],
        "agent_slug": step["agentSlug"],
        "skills": step["skills"],
        "skills_used": step["skillsUsed"],
        "harness": step["harness"],
        "model": step["model"],
        "plan": step["plan"],
        "output": step["output"],
        "error": step["error"],
        "approval": step["approval"],
        "gate_pass": step["gatePass"],
        "gate_reason": step["gateReason"],
        "changed_files": step["changedFiles"],
        "tool_calls": step["toolCalls"],
        "tokens_in": step["tokensIn"],
        "tokens_out": step["tokensOut"],
        "started_at": _time(step["startedAt"]),
        "finished_at": _time(step["finishedAt"]),
        # Not in the checkpoint of a run that started before there was such a thing.
        "taken_from_run_id": step.get("takenFromRunId"),
    }


async def _save_steps(connection: AsyncConnection, run: RowMapping, state: RunState) -> list[Change]:
    """Writes the steps that are new or went on. Their events follow from what is different."""
    run_id = str(run["id"])
    known = {
        row["step_id"]: row
        for row in (await connection.execute(select(run_steps).where(run_steps.c.run_id == run_id))).mappings()
    }
    changes: list[Change] = []
    events: list[dict[str, Any]] = []
    for step in state["steps"]:
        row = _step_row(run_id, step)
        old = known.get(row["step_id"])
        if old is not None and all(old[name] == value for name, value in row.items()):
            continue
        version = await _agent_version(connection, run["project_id"], row) if old is None else None
        statement = upsert(run_steps).values(**row, agent_version=version)
        fresh = {name: statement.excluded[name] for name in row if name not in ("run_id", "step_id")}
        await connection.execute(statement.on_conflict_do_update(index_elements=["run_id", "step_id"], set_=fresh))
        for event, action in _step_events(old, row):
            events.append(event)
            changes.append(Change(run_id, action, row["step_id"]))
    await _add_events(connection, run_id, events)
    return changes


async def _agent_version(connection: AsyncConnection, project_id: str, step: dict[str, Any]) -> str | None:
    """Stands for the instructions of the agent, so that scorecards can compare before and after they changed."""
    if step["agent_slug"] is None or step["taken_from_run_id"]:
        return None
    # An entry of the project comes before one of the platform, as in the extension.
    query = (
        select(func.md5(func.concat_ws("\x1f", agents.c.instructions, func.array_to_string(agents.c.tools, ","))))
        .join(project_agents, project_agents.c.agent_id == agents.c.id)
        .where(
            project_agents.c.project_id == project_id,
            project_agents.c.enabled,
            agents.c.slug == step["agent_slug"],
        )
        .order_by(agents.c.source == "builtin", agents.c.id)
        .limit(1)
    )
    return (await connection.execute(query)).scalar_one_or_none()


def _step_events(old: RowMapping | None, new: dict[str, Any]) -> list[tuple[dict[str, Any], str]]:
    """What happened to a step, in order, each with the action that the gateway is told."""
    id, label = new["step_id"], new["label"] or new["node_id"]
    if new["taken_from_run_id"]:
        # Nothing of it happened in this run.
        event = _event("step.taken_over", id, label, kind=new["kind"], fromRunId=new["taken_from_run_id"])
        return [(event, "completed")] if old is None else []
    found: list[tuple[dict[str, Any], str]] = []
    if old is None:
        found.append((_event("step.started", id, label, kind=new["kind"]), "started"))
    if new["plan"] is not None and (old is None or old["plan"] is None):
        found.append((_event("plan.submitted", id, label), "planned"))
    if new["approval"] and (old is None or not old["approval"]):
        decision = {"approved": new["approval"]["approved"], "decidedBy": new["approval"]["decidedBy"]}
        found.append((_event("approval.decided", id, label, **decision), "decided"))
    if new["gate_pass"] is not None and (old is None or old["gate_pass"] is None):
        found.append((_event("gate.evaluated", id, label, **{"pass": new["gate_pass"]}), "evaluated"))
    if new["status"] != "running" and (old is None or old["status"] == "running"):
        found.append((_event("step.completed", id, label, status=new["status"]), "completed"))
    return found


async def _close_steps(connection: AsyncConnection, run_id: str, end: End) -> list[Change]:
    """A run that has ended has no unfinished steps."""
    query = (
        select(run_steps.c.step_id, run_steps.c.label, run_steps.c.node_id)
        .where(run_steps.c.run_id == run_id, run_steps.c.status == "running")
        .order_by(run_steps.c.seq)
    )
    events = []
    for step in (await connection.execute(query)).mappings().all():
        broken = step["step_id"] in (end.broken_steps or ())
        status = "failed" if broken else "skipped"
        await connection.execute(
            update(run_steps)
            .where(run_steps.c.run_id == run_id, run_steps.c.step_id == step["step_id"])
            .values(status=status, error=end.error if broken else None, finished_at=func.now())
        )
        events.append(_event("step.completed", step["step_id"], step["label"] or step["node_id"], status=status))
    await _add_events(connection, run_id, events)
    return [Change(run_id, "completed", event["step_id"]) for event in events]


async def add_decision(connection: AsyncConnection, run_id: str, step_id: str, *, approved: bool, user_id: str) -> None:
    """What a person decided about a rule. Other decisions are events of their step. The row of the run is locked."""
    summary = "What a rule found"
    event = _event("approval.decided", step_id, summary, approved=approved, decidedBy=user_id, kind="policy")
    await _add_events(connection, run_id, [event])


def _event(type: str, step_id: str, summary: str, **data: Any) -> dict[str, Any]:
    return {"type": type, "step_id": step_id, "summary": summary, "data": data}


async def next_seq(connection: AsyncConnection, run_id: str) -> int:
    """The number of the next event. The row of the run must be locked, or two writers could take the same one."""
    query = select(func.coalesce(func.max(run_events.c.seq), -1)).where(run_events.c.run_id == run_id)
    last: int = (await connection.execute(query)).scalar_one()
    return last + 1


async def _add_events(connection: AsyncConnection, run_id: str, events: list[dict[str, Any]]) -> None:
    if events:
        first = await next_seq(connection, run_id)
        rows = [{**event, "run_id": run_id, "seq": seq, "at": func.now()} for seq, event in enumerate(events, first)]
        await connection.execute(insert(run_events).values(rows))
