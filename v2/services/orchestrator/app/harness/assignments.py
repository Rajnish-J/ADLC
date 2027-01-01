"""The steps that are handed to a harness: one assignment for a plan and one for an execution.

A window asks for the next one, and hands in the result. The result is saved before the run goes on with it, so a
process that stops in between loses nothing: the sweeper sends it again.
"""

import logging
from datetime import timedelta
from typing import TYPE_CHECKING, Any

from sqlalchemy import RowMapping, and_, func, not_, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from app.ai.client import AiClient
from app.db.tables import harness_windows, projects, run_steps, runs, step_assignments
from app.diagnosis.brief import findings_text
from app.environments.check import waits_now
from app.errors import HttpError, conflict, not_found
from app.gates.evaluator import GateEvaluator
from app.gates.policy import DEFAULT_POLICY, GatePolicy
from app.gates.tests_check import command_names
from app.policies.rules import exceptions_of, for_window, guidelines_of, rules_of
from app.policies.service import PolicyChecker
from app.runs.store import ACTIVE, ENDED, OPEN_ASSIGNMENTS, UNCLAIMED, find_run
from app.workflows.compiler import GateRequest, PolicyRequest, PolicyVerdict, StepRequest, Verdict

if TYPE_CHECKING:
    from app.runs.runner import Runner

logger = logging.getLogger(__name__)

OFFLINE_LIMIT = timedelta(minutes=10)
"""How long a step waits for a window that is not there."""
OFFLINE = f"The VS Code window was offline for {OFFLINE_LIMIT.seconds // 60} minutes."


class HarnessHooks:
    """What a run needs from the outside world."""

    def __init__(
        self, engine: AsyncEngine, run_id: str, policy: GatePolicy = DEFAULT_POLICY, ai: AiClient | None = None
    ) -> None:
        self.engine = engine
        self.run_id = run_id
        self.gate = GateEvaluator(engine, run_id, policy, ai)
        self.policies = PolicyChecker(engine, run_id)

    async def request_step(self, request: StepRequest) -> None:
        """Creates the assignment. Asking again for the same step and phase changes nothing."""
        async with self.engine.begin() as connection:
            run = await find_run(connection, self.run_id, lock=True)
            if run is None or run["status"] in ENDED:
                return
            guidelines = await guidelines_of(connection, run)
            values = {
                "run_id": self.run_id,
                "step_id": request.step_id,
                "node_id": request.node_id,
                "phase": request.phase,
                "harness": request.harness,
                "payload": {
                    "agentSlug": request.agent_slug,
                    "skills": list(request.skills),
                    "task": request.task,
                    "approvedPlan": request.approved_plan,
                    **await _tool_groups(connection, run, request),
                    **({"findings": request.findings} if request.findings else {}),
                    **({} if run["purpose"] == "benchmark" else _context(request)),
                    **({"guidelines": guidelines} if guidelines else {}),
                    **_settings(request),
                },
            }
            once = ["run_id", "step_id", "phase"]
            await connection.execute(
                insert(step_assignments).values(values).on_conflict_do_nothing(index_elements=once)
            )

    async def evaluate_gate(self, request: GateRequest) -> Verdict:
        """Checks the work, by the policy of the stage (app/gates/policy.py) and the setting of the gate."""
        return await self.gate.evaluate(request)

    async def check_policies(self, request: PolicyRequest) -> PolicyVerdict:
        """Checks what changed against the rules of the project and of the person (app/policies)."""
        return await self.policies.check(request)


def _settings(request: StepRequest) -> dict[str, Any]:
    """What the workflow says about the work of the agent. Left out is what it does not say."""
    settings = {
        "tools": None if request.tools is None else list(request.tools),
        "model": request.model,
        "maxTurns": request.max_turns,
        "goesOn": request.goes_on or None,
    }
    return {name: value for name, value in settings.items() if value is not None}


def _context(request: StepRequest) -> dict[str, Any]:
    """What the context package of the step is for, and its size. The gateway makes it when the window asks."""
    if request.context == "off":
        return {}
    # The built-in agents say what a step is about when it names no stage.
    stage = request.stage or {"planner": "design", "reviewer": "review"}.get(request.agent_slug)
    if stage == "review":
        purpose = "review"
    else:
        purpose = "plan" if stage == "design" or request.phase == "plan" else "implement"
    return {"context": {"purpose": purpose, "budget": None if request.context == "auto" else request.context}}


async def _tool_groups(connection: AsyncConnection, run: RowMapping, request: StepRequest) -> dict[str, list[str]]:
    """The step gets the tools for tests when the project says how it is tested, and the one for recordings when there
    was an attempt before it. Otherwise the default ones do.

    A try of a benchmark gets nothing that knows the later work of the project, because the solution of its task can be
    in there: not the memory, not the code index, and no recordings."""
    query = select(projects.c.settings).where(projects.c.id == run["project_id"])
    has_tests = bool(command_names((await connection.execute(query)).scalar_one_or_none()))
    more = ["debug"] if has_tests and request.phase == "execute" else []
    if run["purpose"] == "benchmark":
        return {"toolGroups": ["run", *more]}
    if await _was_tried(connection, run, request):
        more.append("recordings")
    return {"toolGroups": ["run", "memory", *more]} if more else {}


async def _was_tried(connection: AsyncConnection, run: RowMapping, request: StepRequest) -> bool:
    """Whether this step ran before in the run, or another run worked on the same story."""
    if run["parent_run_id"] is not None:
        return True
    again = select(run_steps.c.step_id).where(
        run_steps.c.run_id == run["id"],
        run_steps.c.node_id == request.node_id,
        run_steps.c.step_id != request.step_id,
    )
    if (await connection.execute(again.limit(1))).first() is not None:
        return True
    if run["story_id"] is None:
        return False
    earlier = select(runs.c.id).where(
        runs.c.story_id == run["story_id"], runs.c.id != run["id"], runs.c.started_at.is_not(None)
    )
    return (await connection.execute(earlier.limit(1))).first() is not None


async def _claimed_run(connection: AsyncConnection, user_id: str, run_id: str, client_id: str) -> RowMapping:
    """The run, locked, when this user and window may work on it."""
    run = await find_run(connection, run_id, lock=True)
    if run is None:
        raise not_found("There is no such run.")
    if str(run["user_id"]) != user_id:
        raise HttpError(403, "forbidden", "This run was started by someone else.")
    if run["client_id"] not in (None, client_id):
        raise conflict("other_window", "This run is for another VS Code window.")
    return run


async def next_assignment(
    engine: AsyncEngine, user_id: str, run_id: str, client_id: str, harness: str
) -> dict[str, Any]:
    """What a harness does next: a step, a handoff to another harness, waiting, or nothing more.

    A step is given again until its result is in. A handoff ends the turn of the harness that asked.
    """
    async with engine.begin() as connection:
        run = await _claimed_run(connection, user_id, run_id, client_id)
        if run["status"] in ENDED:
            return {"status": "done", "runStatus": run["status"]}
        if run["status"] in UNCLAIMED:
            raise conflict("not_claimed", "Claim the run first.")
        query = (
            select(step_assignments)
            .where(step_assignments.c.run_id == run_id, step_assignments.c.status.in_(OPEN_ASSIGNMENTS))
            .order_by(step_assignments.c.created_at, step_assignments.c.step_id)
        )
        waiting = (await connection.execute(query)).mappings().all()
        mine = next((item for item in waiting if item["harness"] == harness), None)
        if mine is None:
            if waiting:
                return {"status": "handoff", "harness": waiting[0]["harness"]}
            about = {"waitsFor": "environment"} if await waits_now(connection, run) else {}
            return {"status": "wait", "runStatus": run["status"], **about}
        await connection.execute(
            update(step_assignments)
            .where(step_assignments.c.id == mine["id"])
            .values(status="delivered", delivered_at=func.coalesce(step_assignments.c.delivered_at, func.now()))
        )
        payload = dict(mine["payload"])
        # Read now and not kept with the step: a diagnosis quotes evidence, which is deleted at its end date.
        if findings := payload.pop("findings", None):
            payload["findings"] = await findings_text(connection, findings)
        # The rules as they are now, also when they changed since the step was made.
        exceptions = await exceptions_of(connection, str(run["project_id"]))
        if rules := for_window(await rules_of(connection, run), exceptions):
            payload["rules"] = rules
    assignment = {"id": str(mine["id"]), "stepId": mine["step_id"], "nodeId": mine["node_id"], "phase": mine["phase"]}
    return {"status": "assignment", "assignment": {**assignment, "harness": mine["harness"], **payload}}


async def submit(
    runner: "Runner", user_id: str, run_id: str, assignment_id: str, client_id: str, result: dict[str, Any]
) -> None:
    """Saves the result of a step and lets the run go on. Sending the same result again changes nothing."""
    async with runner.engine.begin() as connection:
        run = await _claimed_run(connection, user_id, run_id, client_id)
        query = select(step_assignments).where(
            step_assignments.c.id == assignment_id, step_assignments.c.run_id == run_id
        )
        item = (await connection.execute(query)).mappings().one_or_none()
        if item is None:
            raise not_found("There is no such assignment.")
        if item["status"] == "submitted":
            if item["result"] == result:
                return
            raise conflict("already_submitted", "This step has another result already.")
        if run["status"] in ENDED:
            raise conflict("run_ended", f"This run is already {run['status']}.")
        if item["status"] != "delivered":
            raise conflict("not_delivered", "Ask for the step before you hand in its result.")
        wanted = "plan" if item["phase"] == "plan" else "output"
        other = "output" if wanted == "plan" else "plan"
        if "error" not in result and (wanted not in result or other in result):
            raise conflict("wrong_phase", f"This step takes the {wanted} or an error.")
        await connection.execute(
            update(step_assignments)
            .where(step_assignments.c.id == assignment_id)
            .values(status="submitted", result=result, submitted_at=func.now())
        )
    await _resume(runner, run_id, item["step_id"], item["phase"], result)


async def _resume(runner: "Runner", run_id: str, step_id: str, phase: Any, result: dict[str, Any]) -> None:
    """A run that cannot take the result now gets it from the sweeper."""
    try:
        await runner.resume_step(run_id, step_id, phase, result)
    except HttpError as error:
        logger.info("Step %s of run %s did not go on: %s", step_id, run_id, error.code)
    except Exception:
        logger.exception("Step %s of run %s could not go on", step_id, run_id)


async def resend_results(runner: "Runner") -> None:
    """Gives runs the results that are saved but did not reach their graph."""
    # A step keeps running while a person decides what the rules found in it.
    taken = or_(
        and_(step_assignments.c.phase == "plan", run_steps.c.plan.is_not(None)),
        and_(step_assignments.c.phase == "execute", run_steps.c.output.is_not(None)),
        run_steps.c.error.is_not(None),  # It failed, and the run goes on.
    )
    query = (
        select(step_assignments)
        .join(runs, runs.c.id == step_assignments.c.run_id)
        .join(
            run_steps,
            and_(run_steps.c.run_id == runs.c.id, run_steps.c.step_id == step_assignments.c.step_id),
        )
        .where(
            runs.c.driver == "orchestrator",
            runs.c.status.in_(ACTIVE),
            run_steps.c.status == "running",
            step_assignments.c.status == "submitted",
            not_(taken),
        )
    )
    async with runner.engine.connect() as connection:
        found = (await connection.execute(query)).mappings().all()
    for item in found:
        await _resume(runner, str(item["run_id"]), item["step_id"], item["phase"], item["result"])


async def fail_offline_steps(runner: "Runner") -> None:
    """Fails the steps whose window has been away for too long, counted from when the step was there to be taken."""
    window = and_(harness_windows.c.user_id == runs.c.user_id, harness_windows.c.client_id == runs.c.client_id)
    # greatest() leaves out a null, which is what a window that was never there gives.
    seen = func.greatest(harness_windows.c.last_seen_at, step_assignments.c.created_at)
    query = (
        select(step_assignments)
        .join(runs, runs.c.id == step_assignments.c.run_id)
        .outerjoin(harness_windows, window)
        .where(
            runs.c.driver == "orchestrator",
            runs.c.status.in_(ACTIVE),
            step_assignments.c.status.in_(OPEN_ASSIGNMENTS),
            seen < func.now() - OFFLINE_LIMIT,
        )
    )
    async with runner.engine.connect() as connection:
        found = (await connection.execute(query)).mappings().all()
    for item in found:
        await _resume(runner, str(item["run_id"]), item["step_id"], item["phase"], {"error": OFFLINE})
