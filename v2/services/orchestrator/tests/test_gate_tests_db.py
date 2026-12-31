"""A gate that looks at the tests, in a real Postgres: from the report of a test run to the step that fixes it."""

import asyncio
from datetime import datetime
from typing import Any

from live_runs import CHECKS, Project, process, project_in
from sqlalchemy import select
from test_diagnosis_db import diagnosing, report_of, rows
from test_harness_db import hand_in, service, take
from workflow_specs import agent, in_a_row, node, otherwise, when, workflow

from app.db.tables import run_evaluations, step_assignments
from app.diagnosis.service import Diagnoser
from app.diagnosis.store import database_time
from app.gates.policy import DEFAULT_POLICY, GatePolicy
from app.harness.assignments import HarnessHooks
from app.runs.evidence import delete_evidence
from app.runs.runner import Runner

CODE, FIXED = "a" * 40, "b" * 40
ONLY_TESTS = node("tests", "gate", tests="only", outputVar="Local.Tests")
LOOP = workflow(
    [
        agent("build"),
        ONLY_TESTS,
        when("failed", "Not(Local.Tests.pass)"),
        otherwise("passed"),
        node("again", "goto", targetId="build"),
    ],
    "start build tests failed again",
    "tests passed done",
)
GOOD = {"failed": 0, "exit_code": 0}


async def time_of(project: Project) -> datetime:
    async with project.engine.connect() as connection:
        return await database_time(connection)


async def report(project: Project, diagnoser: Diagnoser, run_id: str, tree: str, **values: Any) -> str | None:
    found = report_of(run_id, await time_of(project), step_id=None, tree_hash=tree, **values)
    if values.get("failed") == 0:
        found.results.pop()
    return await diagnoser.report(project.user_id, "window-1234", 30, found)


async def work(project: Project, runner: Runner, run_id: str, tree: str | None) -> dict[str, Any]:
    """Takes a step and hands it in with the code as it is then."""
    step: dict[str, Any] = (await take(project, runner, run_id))["assignment"]
    await hand_in(
        project,
        runner,
        run_id,
        step["id"],
        {"output": "Done", "checks": CHECKS, **({"treeHash": tree} if tree else {})},
    )
    return step


async def verdicts(project: Project) -> dict[str, tuple[bool, str]]:
    return {row["step_id"]: (row["pass"], row["reason"]) for row in await rows(project, run_evaluations)}


def test_failed_tests_send_the_run_back_with_the_diagnosis(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner, diagnosing(runner) as diagnoser:
            run_id = await project.start(runner, LOOP)
            session_id = await report(project, diagnoser, run_id, CODE)
            assert "findings" not in await work(project, runner, run_id, CODE)
            assert await verdicts(project) == {"tests-1": (False, "Unit tests: 1 of 2 failed.")}
            [row] = await rows(project, run_evaluations)
            assert (row["evaluator"], row["score"], row["required"]) == ("tests_pass", None, True)
            assert row["details"] == {"stage": "implement", "checked": True, "sessionId": session_id}

            findings = (await take(project, runner, run_id))["assignment"]["findings"]
            for part in ("1 of 2 failed", session_id, "The database has no free connection", "Evidence:"):
                assert part in findings
            # What is kept with the step holds nothing of the evidence, so deleting that deletes all of it.
            query = select(step_assignments.c.payload).where(step_assignments.c.step_id == "build-2")
            async with project.engine.connect() as connection:
                payload = (await connection.execute(query)).scalar_one()
            assert payload["findings"] == {"reason": "Unit tests: 1 of 2 failed.", "sessionId": session_id}
            await delete_evidence(project.engine, run_id)
            again = (await take(project, runner, run_id))["assignment"]["findings"]
            assert "It has no diagnosis" in again
            assert "no free connection" not in again

    asyncio.run(scenario())


def test_the_loop_ends_when_the_tests_pass_on_the_current_code(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner, diagnosing(runner) as diagnoser:
            run_id = await project.start(runner, LOOP)
            await report(project, diagnoser, run_id, CODE, **GOOD)
            await work(project, runner, run_id, FIXED)  # Changed after the tests.
            passed, reason = (await verdicts(project))["tests-1"]
            assert not passed
            assert reason.startswith("Files changed after the tests ran")

            await report(project, diagnoser, run_id, FIXED, **GOOD)
            await work(project, runner, run_id, FIXED)
            assert (await verdicts(project))["tests-2"] == (True, "Unit tests: all 1 passed.")
            assert (await project.run(run_id))["status"] == "completed"

    asyncio.run(scenario())


def test_an_agent_that_cannot_run_tests_is_not_checked(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            run_id = await project.start(runner, in_a_row(agent("build"), ONLY_TESTS))
            await work(project, runner, run_id, None)
            run = await project.run(run_id)
            assert run["status"] == "failed"
            assert "tests_pass: Not checked: The project does not say how it is tested." in run["error"]

    asyncio.run(scenario())


def test_an_advisory_check_is_noted_and_does_not_block(database: str) -> None:
    async def scenario() -> None:
        # Without AI the others are not checked either, and this policy lets that pass.
        policy = GatePolicy(fail_closed=False, steps=DEFAULT_POLICY.steps)
        async with project_in(database) as project, process(database) as runner, diagnosing(runner) as diagnoser:
            runner.hooks = lambda run_id: HarnessHooks(runner.engine, run_id, policy)
            run_id = await project.start(runner, in_a_row(agent("build"), node("check", "gate", tests="advisory")))
            await report(project, diagnoser, run_id, CODE)
            await work(project, runner, run_id, CODE)
            assert (await project.run(run_id))["status"] == "completed"
            [found] = [row for row in await rows(project, run_evaluations) if row["evaluator"] == "tests_pass"]
            assert (found["pass"], found["required"]) == (False, False)

    asyncio.run(scenario())
