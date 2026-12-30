"""The VS Code windows that are open, and the harnesses each of them has.

A window says that it is there every 15 seconds. It is online for a while after that.
"""

from collections.abc import Collection
from datetime import timedelta
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import harness_windows, projects
from app.errors import conflict
from app.workflows.spec import AgentNode, WorkflowSpec

ONLINE = timedelta(seconds=45)
FORGOTTEN = timedelta(days=1)


CHECKS, GIT = "checks", "git"
"""The features a window needs for any run, as WINDOW_FEATURES in packages/contracts/src/runs.ts."""
ENVIRONMENT = "environment"
"""The feature it needs only for a run that waits until its environment is ready."""


async def heartbeat(
    connection: AsyncConnection,
    user_id: str,
    client_id: str,
    harnesses: Collection[str],
    features: Collection[str] = (),
) -> None:
    values = {
        "user_id": user_id,
        "client_id": client_id,
        "harnesses": sorted(set(harnesses)),
        "features": sorted(set(features)),
    }
    statement = insert(harness_windows).values(values)
    await connection.execute(
        statement.on_conflict_do_update(
            index_elements=["user_id", "client_id"],
            set_={
                "harnesses": statement.excluded.harnesses,
                "features": statement.excluded.features,
                "last_seen_at": func.now(),
            },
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


def allowed_harnesses(settings: dict[str, Any]) -> frozenset[str]:
    """The only harnesses a project lets its runs use. Empty when all are allowed. The gateway checks the setting when
    it is saved, so a value of another shape is not a limit that anybody set."""
    allowed = settings.get("allowedHarnesses")
    if not isinstance(allowed, list) or not all(isinstance(harness, str) for harness in allowed):
        return frozenset()
    return frozenset(allowed)


async def require_allowed(connection: AsyncConnection, project_id: str, required: frozenset[str]) -> None:
    """Answers 409 unless the project allows every one of them."""
    query = select(projects.c.settings).where(projects.c.id == project_id)
    allowed = allowed_harnesses((await connection.execute(query)).scalar_one())
    refused = sorted(required - allowed) if allowed else []
    if refused:
        raise conflict(
            "harness_not_allowed",
            f"This project does not allow every harness this workflow needs. Not allowed: {', '.join(refused)}.",
            {"notAllowed": refused},
        )


async def require_harnesses(
    connection: AsyncConnection,
    user_id: str,
    client_id: str | None,
    required: frozenset[str],
    *,
    checks_environment: bool = False,
) -> None:
    """Answers 409 unless one online window of the user has them all and can check the rules of the project: that
    window, when the run is meant for one."""
    if not required:  # A workflow without agent steps needs no harness.
        return
    query = select(harness_windows.c.harnesses, harness_windows.c.features).where(
        harness_windows.c.user_id == user_id, harness_windows.c.last_seen_at > func.now() - ONLINE
    )
    if client_id is not None:
        query = query.where(harness_windows.c.client_id == client_id)
    windows = (await connection.execute(query)).all()
    lacking = [required.difference(window.harnesses) for window in windows]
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
    # Better now than after the work: without them, the first step would be stopped.
    able = [set(window.features or ()) for window in windows if required.issubset(window.harnesses)]
    needed = {CHECKS, GIT, ENVIRONMENT} if checks_environment else {CHECKS, GIT}
    if any(needed <= features for features in able):
        return
    if any({CHECKS, GIT} <= features for features in able):
        raise conflict(
            "extension_outdated",
            "This run waits until the environment of the project is ready, and the ADLC extension in this VS Code "
            "window is too old to check that. Update it and try again.",
        )
    if any(CHECKS in features for features in able):
        raise conflict(
            "no_git",
            "The folder that is open in VS Code is not in a git repository, or VS Code cannot find git. The rules of "
            "the project are checked with git. Install git, run `git init` in the folder, and try again.",
        )
    raise conflict(
        "extension_outdated",
        "The ADLC extension in this VS Code window is too old to check the rules of the project. Update it and try "
        "again.",
    )
