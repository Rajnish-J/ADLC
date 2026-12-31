"""The check of the environment before a run, in a real Postgres (ADR 0014)."""

import asyncio
import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import pytest
from live_runs import CHECKS, FEATURES, HARNESSES, WINDOW, Project, process, project_in
from sqlalchemy import text
from workflow_specs import agent, in_a_row, node

from app.environments.check import environment_checked
from app.errors import HttpError
from app.harness.assignments import HarnessHooks, next_assignment, submit
from app.harness.windows import heartbeat
from app.runs.retry import RetryRequest
from app.runs.runner import Runner
from app.runs.sweeper import sweep
from app.workflows.spec import WorkflowSpec

WORK = in_a_row(agent("work"))
CHECKED = WORK.model_copy(update={"check_environment": True})
WAITING = {"status": "wait", "runStatus": "running", "waitsFor": "environment"}
NOBODY = "00000000-0000-4000-8000-000000000000"


@asynccontextmanager
async def service(database: str) -> AsyncIterator[Runner]:
    async with process(database) as runner:
        runner.hooks = lambda run_id: HarnessHooks(runner.engine, run_id)
        yield runner


async def refusal(action: Any) -> str:
    with pytest.raises(HttpError) as caught:
        await action
    return caught.value.code


async def open_window(project: Project, *features: str) -> None:
    async with project.engine.begin() as connection:
        await heartbeat(connection, project.user_id, WINDOW, HARNESSES, (*FEATURES, *features))


async def set_project(project: Project, check: bool) -> None:
    settings = json.dumps({"environment": {"checkBeforeRun": check}})
    await project.execute("UPDATE projects SET settings = cast(:settings AS jsonb)", settings=settings)


async def take(project: Project, runner: Runner, run_id: str) -> dict[str, Any]:
    return await next_assignment(runner.engine, project.user_id, run_id, WINDOW, "claude-code")


async def tell(project: Project, runner: Runner, run_id: str, check_id: str) -> None:
    await environment_checked(runner, project.user_id, run_id, check_id, WINDOW)
    await runner.idle()


async def facts(project: Project, run_id: str) -> list[tuple[str, dict[str, Any]]]:
    query = text(
        "SELECT summary, data FROM run_events WHERE run_id = :id AND type = 'environment.checked' ORDER BY seq"
    )
    async with project.engine.connect() as connection:
        return [(row.summary, row.data) for row in await connection.execute(query, {"id": run_id})]


@pytest.mark.parametrize(
    ("project_says", "workflow_says", "waits"),
    [(False, None, False), (True, None, True), (True, False, False), (False, True, True)],
)
def test_the_workflow_decides_and_otherwise_the_project(
    database: str, project_says: bool, workflow_says: bool | None, waits: bool
) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            await set_project(project, project_says)
            await open_window(project, "environment")
            spec = WORK.model_copy(update={"check_environment": workflow_says})
            run_id = await project.start(runner, spec)
            assert (await project.run(run_id))["environment_check"] is waits
            answer = await take(project, runner, run_id)
            assert answer == WAITING if waits else answer["status"] == "assignment"

    asyncio.run(scenario())


def test_a_run_without_an_agent_does_not_wait(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            spec: WorkflowSpec = in_a_row(node("ask", "approval", question="Go on?"))
            run_id = await project.start(runner, spec.model_copy(update={"check_environment": True}))
            assert (await project.run(run_id))["status"] == "awaiting_approval"

    asyncio.run(scenario())


def test_only_a_run_that_waits_needs_an_extension_that_can_check(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            assert await refusal(project.request(runner, CHECKED)) == "extension_outdated"
            await project.start(runner, WORK)

            await open_window(project, "environment")
            run_id = await project.request(runner, CHECKED)
            await open_window(project)
            assert await refusal(runner.claim(run_id, WINDOW)) == "extension_outdated"

    asyncio.run(scenario())


def test_a_failed_check_holds_the_run_and_the_same_run_goes_on_after_the_fix(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project:
            await open_window(project, "environment")
            async with service(database) as runner:
                run_id = await project.start(runner, CHECKED)
                failed = await project.add_check(run_id, "variable", "variable", "tool")
                await tell(project, runner, run_id, failed)
                await tell(project, runner, run_id, failed)  # The answer was lost, so it is told again.
                await sweep(runner)
                await runner.idle()
                assert await take(project, runner, run_id) == WAITING
                assert await project.steps(run_id) == []
            # The orchestrator started again meanwhile.
            async with service(database) as runner:
                await sweep(runner)
                await runner.idle()
                assert (await project.run(run_id))["status"] == "running"
                await tell(project, runner, run_id, await project.add_check(run_id))
                answer = await take(project, runner, run_id)
                assert answer["status"] == "assignment"
                # Its agent asks once more while it works: that is only written down.
                await tell(project, runner, run_id, await project.add_check(run_id, "port"))
                work = {"output": "Built it", "checks": CHECKS}
                await submit(runner, project.user_id, run_id, answer["assignment"]["id"], WINDOW, work)
                await runner.idle()
                assert (await project.run(run_id))["status"] == "completed"
            assert await facts(project, run_id) == [
                ("Missing or wrong: 2 variables, 1 tool", {"passed": False, "problems": {"variable": 2, "tool": 1}}),
                ("Ready", {"passed": True, "problems": {}}),
                ("Missing or wrong: 1 port", {"passed": False, "problems": {"port": 1}}),
            ]

    asyncio.run(scenario())


def test_the_sweeper_tells_the_run_about_a_check_that_was_lost(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            await open_window(project, "environment")
            run_id = await project.start(runner, CHECKED)
            await project.add_check(run_id)
            await project.add_check(run_id, "tool")
            await sweep(runner)
            await runner.idle()
            assert (await take(project, runner, run_id))["status"] == "assignment"

    asyncio.run(scenario())


def test_a_run_that_tries_again_waits_too(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            await open_window(project, "environment")
            spec = in_a_row(agent("plan"), agent("build")).model_copy(update={"check_environment": True})
            first = await project.start(runner, spec)
            await tell(project, runner, first, await project.add_check(first))
            for result in ({"output": "Planned", "checks": CHECKS}, {"error": "It broke"}):
                step = (await take(project, runner, first))["assignment"]["id"]
                await submit(runner, project.user_id, first, step, WINDOW, result)
                await runner.idle()

            again = await runner.retry(project.user_id, RetryRequest(first, "build-1"))
            await runner.claim(again, WINDOW)
            await runner.idle()
            assert await take(project, runner, again) == WAITING
            await tell(project, runner, again, await project.add_check(again))
            assert (await take(project, runner, again))["assignment"]["stepId"] == "build-1"

    asyncio.run(scenario())


def test_a_try_of_a_benchmark_ends_because_nobody_would_fix_it(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            await open_window(project, "environment")
            run_id = await project.request(runner, CHECKED, story_id=None, prompt="Fix it", purpose="benchmark")
            await runner.claim(run_id, WINDOW)
            await runner.idle()
            await tell(project, runner, run_id, await project.add_check(run_id, "service"))
            run = await project.run(run_id)
            assert (run["status"], run["error"]) == (
                "failed",
                "The environment is not ready. Missing or wrong: 1 service.",
            )

    asyncio.run(scenario())


def test_only_the_window_and_the_person_of_the_run_can_tell_about_it(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            await open_window(project, "environment")
            run_id = await project.start(runner, CHECKED)
            other = await project.start(runner, CHECKED)
            check = await project.add_check(run_id)
            person = project.user_id
            assert await refusal(environment_checked(runner, NOBODY, run_id, check, WINDOW)) == "forbidden"
            assert await refusal(environment_checked(runner, person, run_id, check, "window-9999")) == "other_window"
            assert await refusal(environment_checked(runner, person, other, check, WINDOW)) == "not_found"
            assert await refusal(environment_checked(runner, person, NOBODY, check, WINDOW)) == "not_found"
            await runner.cancel(person, run_id, None)
            assert await refusal(environment_checked(runner, person, run_id, check, WINDOW)) == "run_ended"

    asyncio.run(scenario())
