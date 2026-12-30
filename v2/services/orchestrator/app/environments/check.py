"""The check of the environment before a run (ADR 0014).

The extension makes the check and the gateway stores it. Here the run learns of it: with a check that passes it goes on,
and with any other it keeps waiting, so that the person can fix the problem. The event about it has only numbers in it,
because everyone in the project reads the events, and a check is only for the person whose computer it is about.
"""

import logging
from collections import Counter
from typing import TYPE_CHECKING, Any

from sqlalchemy import ColumnElement, RowMapping, exists, func, insert, not_, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import environment_checks, projects, run_events, run_steps, runs
from app.errors import HttpError, conflict, not_found
from app.runs.evidence import was_deleted
from app.runs.store import ENDED, UNCLAIMED, find_run, next_seq
from app.workflows.spec import AgentNode, WorkflowSpec

if TYPE_CHECKING:
    from app.runs.runner import Runner

logger = logging.getLogger(__name__)

CHECKED = "environment.checked"
NOT_READY = "The environment is not ready"
"""How the reason of a run begins that ended because of it. The gateway skips a try of a benchmark that has it."""
WRONG = ("missing", "problem")
"""The items that stop a run, as `checkPasses` in packages/contracts/src/environments.ts."""


async def waits_for_environment(connection: AsyncConnection, project_id: str, spec: WorkflowSpec) -> bool:
    """Whether a new run waits until its environment is ready: the workflow says so, or else the project."""
    if not any(isinstance(node, AgentNode) for node in spec.nodes):  # Nothing of it happens on a computer.
        return False
    if spec.check_environment is not None:
        return spec.check_environment
    settings = (await connection.execute(select(projects.c.settings).where(projects.c.id == project_id))).scalar_one()
    environment = settings.get("environment") if isinstance(settings, dict) else None
    return isinstance(environment, dict) and environment.get("checkBeforeRun") is True


def _has_begun(run_id: Any) -> ColumnElement[bool]:
    """Whether the run has a step of its own. Those of an earlier run are there while it still waits."""
    return exists().where(run_steps.c.run_id == run_id, run_steps.c.taken_from_run_id.is_(None))


async def waits_now(connection: AsyncConnection, run: RowMapping) -> bool:
    """Whether the run still waits for a check that passes."""
    if not run["environment_check"] or run["status"] != "running":
        return False
    ready = exists().where(environment_checks.c.run_id == run["id"], environment_checks.c.passed)
    return bool((await connection.execute(select(not_(_has_begun(run["id"]) | ready)))).scalar_one())


async def environment_checked(runner: "Runner", user_id: str, run_id: str, check_id: str, client_id: str) -> None:
    """Records a check of the run, and lets the run go on when it waited for it. Telling it again changes nothing."""
    async with runner.engine.begin() as connection:
        run = await find_run(connection, run_id, lock=True)
        if run is None:
            raise not_found("There is no such run.")
        if str(run["user_id"]) != user_id:
            raise HttpError(403, "forbidden", "This run was started by someone else.")
        if run["status"] in UNCLAIMED:
            raise conflict("not_claimed", "Claim the run first.")
        if run["client_id"] != client_id:
            raise conflict("other_window", "This run is for another VS Code window.")
        if run["status"] in ENDED:
            raise conflict("run_ended", f"This run is already {run['status']}.")
        query = select(environment_checks).where(
            environment_checks.c.id == check_id, environment_checks.c.run_id == run_id
        )
        check = (await connection.execute(query)).mappings().one_or_none()
        if check is None:
            raise not_found("There is no such check.")
        await _record(connection, run_id, check)
        is_waiting = run["environment_check"] and not await connection.scalar(select(_has_begun(run_id)))
    if is_waiting:
        await _resume(runner, run_id, check, unattended=run["purpose"] == "benchmark")


async def resend_checks(runner: "Runner") -> None:
    """Gives runs the check that is saved but did not reach their graph."""
    query = (
        select(environment_checks, runs.c.purpose)
        .ext(distinct_on(environment_checks.c.run_id))
        .join(runs, runs.c.id == environment_checks.c.run_id)
        .where(
            runs.c.driver == "orchestrator",
            runs.c.status == "running",
            runs.c.environment_check,
            not_(_has_begun(runs.c.id)),
        )
        # One that passed counts for good: the run was told that it can go on.
        .order_by(environment_checks.c.run_id, environment_checks.c.passed.desc(), environment_checks.c.checked_at)
    )
    async with runner.engine.connect() as connection:
        found = (await connection.execute(query)).mappings().all()
    for check in found:
        await _resume(runner, str(check["run_id"]), check, unattended=check["purpose"] == "benchmark")


async def _resume(runner: "Runner", run_id: str, check: RowMapping, *, unattended: bool) -> None:
    """A run that cannot go on now is told again by the sweeper."""
    if not check["passed"] and not unattended:
        return
    # Nobody attends a try of a benchmark, so nobody would fix it.
    reason = None if check["passed"] else f"{NOT_READY}. {_summary(check['items'])}."
    try:
        await runner.environment_checked(run_id, reason=reason)
    except HttpError as error:
        logger.info("Run %s did not go on after its check: %s", run_id, error.code)
    except Exception:
        logger.exception("Run %s could not go on after its check", run_id)


async def _record(connection: AsyncConnection, run_id: str, check: RowMapping) -> None:
    known = select(exists().where(run_events.c.run_id == run_id, run_events.c.evidence_id == check["id"]))
    if (await connection.execute(known)).scalar_one() or await was_deleted(connection, run_id):
        return
    event = {
        "run_id": run_id,
        "seq": await next_seq(connection, run_id),
        "at": func.now(),
        "type": CHECKED,
        "summary": "Ready" if check["passed"] else _summary(check["items"]),
        "data": {"passed": check["passed"], "problems": _counts(check["items"])},
        "evidence_id": check["id"],
    }
    await connection.execute(insert(run_events).values(event))


def _counts(items: list[dict[str, Any]]) -> dict[str, int]:
    """How many of each kind are missing or wrong."""
    return dict(Counter(item["kind"] for item in items if item["status"] in WRONG))


NAMES = {
    "description": ("mistake in the description", "mistakes in the description"),
    "tool": ("tool", "tools"),
    "package": ("set of packages", "sets of packages"),
    "variable": ("variable", "variables"),
    "port": ("port", "ports"),
    "service": ("service", "services"),
}


def _summary(items: list[dict[str, Any]]) -> str:
    """For example "Missing or wrong: 1 tool, 2 variables"."""
    parts = [f"{count} {NAMES[kind][count > 1]}" for kind, count in _counts(items).items()]
    return f"Missing or wrong: {', '.join(parts)}"
