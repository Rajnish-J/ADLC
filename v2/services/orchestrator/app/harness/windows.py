"""The VS Code windows that are open, and the harnesses each of them has.

A window says that it is there every 15 seconds. It is online for a while after that.
"""

from collections.abc import Collection
from datetime import timedelta

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import harness_windows
from app.errors import conflict
from app.workflows.spec import AgentNode, WorkflowSpec

ONLINE = timedelta(seconds=45)
FORGOTTEN = timedelta(days=1)


async def heartbeat(connection: AsyncConnection, user_id: str, client_id: str, harnesses: Collection[str]) -> None:
    values = {"user_id": user_id, "client_id": client_id, "harnesses": sorted(set(harnesses))}
    statement = insert(harness_windows).values(values)
    await connection.execute(
        statement.on_conflict_do_update(
            index_elements=["user_id", "client_id"],
            set_={"harnesses": statement.excluded.harnesses, "last_seen_at": func.now()},
        )
    )


async def sign_off(connection: AsyncConnection, user_id: str, client_id: str) -> None:
    """The window has no harness from now on. Its row stays, so its open steps get the usual time to be picked up."""
    await connection.execute(
        update(harness_windows)
        .where(harness_windows.c.user_id == user_id, harness_windows.c.client_id == client_id)
        .values(harnesses=[], last_seen_at=func.now())
    )


async def forget_windows(connection: AsyncConnection) -> None:
    await connection.execute(delete(harness_windows).where(harness_windows.c.last_seen_at < func.now() - FORGOTTEN))


def required_harnesses(spec: WorkflowSpec, default: str) -> frozenset[str]:
    """A step runs in the harness it names, and otherwise in that of the run."""
    return frozenset(node.data.harness or default for node in spec.nodes if isinstance(node, AgentNode))


async def require_harnesses(
    connection: AsyncConnection, user_id: str, client_id: str | None, required: frozenset[str]
) -> None:
    """Answers 409 unless one online window of the user has them all: that window, when the run is meant for one."""
    if not required:  # A workflow without agent steps needs no harness.
        return
    query = select(harness_windows.c.harnesses).where(
        harness_windows.c.user_id == user_id, harness_windows.c.last_seen_at > func.now() - ONLINE
    )
    if client_id is not None:
        query = query.where(harness_windows.c.client_id == client_id)
    lacking = [required.difference(harnesses) for harnesses in (await connection.execute(query)).scalars()]
    # The window that comes closest says what to add.
    closest: frozenset[str] = min(lacking, key=lambda names: len(names), default=required)
    missing = sorted(closest)
    if missing:
        where = "This VS Code window does" if client_id else "No VS Code window that is online does"
        raise conflict(
            "missing_harnesses",
            f"{where} not have every harness this workflow needs. Missing: {', '.join(missing)}.",
            {"missing": missing},
        )
