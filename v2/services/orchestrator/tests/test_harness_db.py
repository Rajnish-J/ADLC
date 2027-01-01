"""The harness protocol in a real Postgres: which windows can take a run, and how its steps reach them."""

import asyncio
import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import pytest
from live_runs import CHECKS, FEATURES, WINDOW, Project, process, project_in
from sqlalchemy import text
from workflow_specs import agent, in_a_row, node

from app.errors import HttpError
from app.harness.assignments import OFFLINE, HarnessHooks, next_assignment, submit
from app.harness.windows import heartbeat, sign_off
from app.runs.retry import RetryRequest
from app.runs.runner import Runner
from app.runs.sweeper import sweep
from app.workflows.compiler import StepRequest
from app.workflows.spec import WorkflowSpec

OTHER_WINDOW = "window-5678"
NOBODY = "00000000-0000-4000-8000-000000000000"
UNPINNED = in_a_row(agent("work"))
PINNED = in_a_row(agent("design", harness="claude-code"), agent("build", harness="copilot"))
PLANNED = in_a_row(agent("work", plan=True))
DONE_WORK = {"output": "Built it", "tokensIn": 3, "tokensOut": 4, "checks": CHECKS}


@asynccontextmanager
async def service(database: str) -> AsyncIterator[Runner]:
    """An orchestrator that hands steps to harnesses, as the real one does."""
    async with process(database) as runner:
        runner.hooks = lambda run_id: HarnessHooks(runner.engine, run_id)
        yield runner


async def refusal(action: Any) -> tuple[int, str]:
    with pytest.raises(HttpError) as caught:
        await action
    return caught.value.status, caught.value.code


async def open_window(
    project: Project, *harnesses: str, client_id: str = WINDOW, features: tuple[str, ...] = FEATURES
) -> None:
    async with project.engine.begin() as connection:
        await heartbeat(connection, project.user_id, client_id, harnesses, features)


async def age_window(project: Project, age: str, client_id: str = WINDOW) -> None:
    statement = "UPDATE harness_windows SET last_seen_at = now() - cast(:age AS interval) WHERE client_id = :id"
    await project.execute(statement, age=age, id=client_id)


async def take(project: Project, runner: Runner, run_id: str, harness: str = "claude-code") -> dict[str, Any]:
    return await next_assignment(runner.engine, project.user_id, run_id, WINDOW, harness)


async def hand_in(project: Project, runner: Runner, run_id: str, assignment: str, result: dict[str, Any]) -> None:
    await submit(runner, project.user_id, run_id, assignment, WINDOW, result)
    await runner.idle()


async def assignments(project: Project, run_id: str) -> list[tuple[str, str, str, str]]:
    query = text(
        "SELECT step_id, phase::text, harness, status::text FROM step_assignments WHERE run_id = :id"
        " ORDER BY created_at, step_id"
    )
    async with project.engine.connect() as connection:
        return [tuple(row) for row in await connection.execute(query, {"id": run_id})]


# Which windows can take a run


@pytest.mark.parametrize(
    ("spec", "harnesses", "missing"),
    [
        (UNPINNED, ["copilot"], ["claude-code"]),  # An unpinned step runs in the harness of the run.
        (PINNED, ["claude-code"], ["copilot"]),
        (PINNED, ["cursor"], ["claude-code", "copilot"]),
    ],
)
def test_a_run_needs_a_window_with_every_harness(
    database: str, spec: WorkflowSpec, harnesses: list[str], missing: list[str]
) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            await open_window(project, *harnesses)
            with pytest.raises(HttpError) as caught:
                await project.request(runner, spec)
            assert (caught.value.status, caught.value.code) == (409, "missing_harnesses")
            assert caught.value.details == {"missing": missing}
            assert await project.activity() == []

    asyncio.run(scenario())


def test_two_windows_do_not_add_up_and_a_silent_one_does_not_count(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            await open_window(project, "claude-code")
            await open_window(project, "copilot", client_id=OTHER_WINDOW)
            assert await refusal(project.request(runner, PINNED)) == (409, "missing_harnesses")

            await open_window(project, "claude-code", "copilot", client_id=OTHER_WINDOW)
            await project.request(runner, PINNED)
            assert await refusal(project.request(runner, PINNED, client_id=WINDOW)) == (409, "missing_harnesses")

            await age_window(project, "46 seconds", OTHER_WINDOW)
            assert await refusal(project.request(runner, PINNED)) == (409, "missing_harnesses")

            await open_window(project, "claude-code", "copilot", client_id=OTHER_WINDOW)
            async with project.engine.begin() as connection:
                await sign_off(connection, project.user_id, OTHER_WINDOW)
            assert await refusal(project.request(runner, PINNED)) == (409, "missing_harnesses")

    asyncio.run(scenario())


def test_a_run_needs_harnesses_that_the_project_allows(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:

            async def allow(settings: str) -> None:
                await project.execute("UPDATE projects SET settings = cast(:settings AS jsonb)", settings=settings)

            await allow('{"allowedHarnesses": ["claude-code"]}')
            with pytest.raises(HttpError) as caught:
                await project.request(runner, PINNED)
            assert (caught.value.status, caught.value.code) == (409, "harness_not_allowed")
            assert caught.value.details == {"notAllowed": ["copilot"]}
            assert await project.activity() == []
            # An unpinned step runs in the harness of the run, which is allowed.
            await project.request(runner, UNPINNED)

            # Without a list, or with an empty one, every harness is allowed.
            for settings in ("{}", '{"allowedHarnesses": []}'):
                await allow(settings)
                run_id = await project.request(runner, PINNED)

            # The list as it is when the run is claimed counts too.
            await allow('{"allowedHarnesses": ["copilot"]}')
            assert await refusal(runner.claim(run_id, WINDOW)) == (409, "harness_not_allowed")
            assert (await project.run(run_id))["status"] == "requested"
            await allow('{"allowedHarnesses": ["claude-code", "copilot"]}')
            await runner.claim(run_id, WINDOW)
            await runner.idle()

    asyncio.run(scenario())


def test_the_window_that_claims_must_have_every_harness(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            run_id = await project.request(runner, PINNED)
            await open_window(project, "claude-code", client_id=OTHER_WINDOW)
            assert await refusal(runner.claim(run_id, OTHER_WINDOW)) == (409, "missing_harnesses")
            run = await project.run(run_id)
            assert (run["status"], run["client_id"]) == ("requested", None)
            await runner.claim(run_id, WINDOW)
            await runner.idle()

    asyncio.run(scenario())


def test_a_run_needs_a_window_that_can_check_the_rules(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            await open_window(project, "claude-code", features=())
            assert await refusal(project.request(runner, UNPINNED)) == (409, "extension_outdated")
            await open_window(project, "claude-code", features=("checks",))
            assert await refusal(project.request(runner, UNPINNED)) == (409, "no_git")

            await open_window(project, "claude-code", client_id=OTHER_WINDOW)
            run_id = await project.request(runner, UNPINNED)
            assert await refusal(runner.claim(run_id, WINDOW)) == (409, "no_git")
            assert (await project.run(run_id))["status"] == "requested"
            await runner.claim(run_id, OTHER_WINDOW)
            await runner.idle()

    asyncio.run(scenario())


def test_a_workflow_without_agents_needs_no_window(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            await project.execute("DELETE FROM harness_windows")
            await project.request(runner, in_a_row(node("ask", "approval", question="Merge it?")))

    asyncio.run(scenario())


# Taking and handing in steps


def test_a_step_is_planned_and_executed_through_its_assignments(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            run_id = await project.start(runner, PLANNED)
            first = await take(project, runner, run_id)
            assert first["status"] == "assignment"
            plan = first["assignment"]
            assert (plan["stepId"], plan["phase"], plan["harness"]) == ("work-1", "plan", "claude-code")
            assert (plan["agentSlug"], plan["approvedPlan"]) == ("planner", None)
            assert plan["task"].startswith("DEMO-1: Login")
            assert await take(project, runner, run_id) == first  # Asked again, after a lost answer.
            assert await assignments(project, run_id) == [("work-1", "plan", "claude-code", "delivered")]

            wrong = submit(runner, project.user_id, run_id, plan["id"], WINDOW, DONE_WORK)
            assert await refusal(wrong) == (409, "wrong_phase")
            await hand_in(project, runner, run_id, plan["id"], {"plan": "Do it", "tokensIn": 1, "tokensOut": 2})
            await hand_in(project, runner, run_id, plan["id"], {"plan": "Do it", "tokensIn": 1, "tokensOut": 2})
            changed = submit(runner, project.user_id, run_id, plan["id"], WINDOW, {"plan": "Other"})
            assert await refusal(changed) == (409, "already_submitted")

            assert plan["context"] == {"purpose": "plan", "budget": None}
            assert "toolGroups" not in plan
            commands = '[{"name": "Unit tests", "runner": "vitest", "command": "npm test"}]'
            await project.execute(f"""UPDATE projects SET settings = '{{"testing": {{"commands": {commands}}}}}'""")

            # A person has to approve the plan, so there is nothing to take.
            assert await take(project, runner, run_id) == {"status": "wait", "runStatus": "awaiting_approval"}
            await runner.decide(project.user_id, run_id, "work-1", True, None)
            await runner.idle()
            execute = (await take(project, runner, run_id))["assignment"]
            assert (execute["phase"], execute["approvedPlan"]) == ("execute", "Do it")
            assert execute["context"]["purpose"] == "plan"  # The planner designs, also when it does its work.
            assert execute["toolGroups"] == ["run", "memory", "debug"]  # The project says how it is tested.
            await hand_in(project, runner, run_id, execute["id"], DONE_WORK)

            run = await project.run(run_id)
            assert (run["status"], run["tokens_in"], run["tokens_out"]) == ("completed", 4, 6)
            assert await take(project, runner, run_id) == {"status": "done", "runStatus": "completed"}
            assert await assignments(project, run_id) == [
                ("work-1", "plan", "claude-code", "submitted"),
                ("work-1", "execute", "claude-code", "submitted"),
            ]

    asyncio.run(scenario())


def test_the_next_step_of_another_harness_is_a_handoff(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            run_id = await project.start(runner, PINNED)
            assert await take(project, runner, run_id, "copilot") == {"status": "handoff", "harness": "claude-code"}
            design = (await take(project, runner, run_id))["assignment"]
            await hand_in(project, runner, run_id, design["id"], DONE_WORK)

            assert await take(project, runner, run_id) == {"status": "handoff", "harness": "copilot"}
            build = (await take(project, runner, run_id, "copilot"))["assignment"]
            assert (build["nodeId"], build["task"]) == ("build", "Built it")
            await hand_in(project, runner, run_id, build["id"], {"error": "The build broke"})
            run = await project.run(run_id)
            assert (run["status"], run["error"]) == ("failed", '"Build" failed: The build broke')

    asyncio.run(scenario())


def test_only_the_owner_in_the_claimed_window_takes_steps(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            run_id = await project.request(runner, UNPINNED)
            assert await refusal(take(project, runner, run_id)) == (409, "not_claimed")
            await runner.claim(run_id, WINDOW)
            await runner.idle()

            stranger = next_assignment(runner.engine, NOBODY, run_id, WINDOW, "claude-code")
            assert await refusal(stranger) == (403, "forbidden")
            elsewhere = next_assignment(runner.engine, project.user_id, run_id, OTHER_WINDOW, "claude-code")
            assert await refusal(elsewhere) == (409, "other_window")
            assert await refusal(take(project, runner, NOBODY)) == (404, "not_found")

            unknown = submit(runner, project.user_id, run_id, NOBODY, WINDOW, DONE_WORK)
            assert await refusal(unknown) == (404, "not_found")
            async with project.engine.connect() as connection:
                item = str((await connection.execute(text("SELECT id FROM step_assignments"))).scalar_one())
            early = submit(runner, project.user_id, run_id, item, WINDOW, DONE_WORK)
            assert await refusal(early) == (409, "not_delivered")
            other = submit(runner, NOBODY, run_id, item, WINDOW, DONE_WORK)
            assert await refusal(other) == (403, "forbidden")

    asyncio.run(scenario())


def test_asking_for_a_step_again_creates_one_assignment(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            run_id = await project.start(runner, UNPINNED)
            async with project.engine.begin() as connection:
                await connection.execute(
                    text(
                        'UPDATE step_assignments SET payload = payload || cast(\'{"task": "kept"}\' AS jsonb)'
                        " WHERE run_id = :id"
                    ),
                    {"id": run_id},
                )
            request = StepRequest("work-1", "work", "execute", "planner", (), "claude-code", "again", None)
            await HarnessHooks(runner.engine, run_id).request_step(request)
            assert (await take(project, runner, run_id))["assignment"]["task"] == "kept"
            assert len(await assignments(project, run_id)) == 1

    asyncio.run(scenario())


def test_a_cancelled_run_takes_its_assignments_with_it(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            run_id = await project.start(runner, UNPINNED)
            item = (await take(project, runner, run_id))["assignment"]["id"]
            await runner.cancel(project.user_id, run_id, None)
            await runner.idle()
            assert await assignments(project, run_id) == [("work-1", "execute", "claude-code", "cancelled")]
            assert await take(project, runner, run_id) == {"status": "done", "runStatus": "cancelled"}
            late = submit(runner, project.user_id, run_id, item, WINDOW, DONE_WORK)
            assert await refusal(late) == (409, "run_ended")

    asyncio.run(scenario())


# The sweeper


def test_a_result_that_did_not_reach_the_run_is_sent_again(database: str, monkeypatch: pytest.MonkeyPatch) -> None:
    async def scenario() -> None:
        async with project_in(database) as project:
            async with service(database) as runner:
                run_id = await project.start(runner, PLANNED)
                item = (await take(project, runner, run_id))["assignment"]["id"]

                async def dies(*_args: Any) -> None:
                    raise RuntimeError("The process stops here.")

                monkeypatch.setattr(runner, "resume_step", dies)
                await hand_in(project, runner, run_id, item, {"plan": "Do it"})
                assert (await project.run(run_id))["status"] == "running"
            async with service(database) as restarted:
                await sweep(restarted)
                await restarted.idle()
                assert (await project.run(run_id))["status"] == "awaiting_approval"
                await sweep(restarted)  # The plan is taken, so it is not sent again.
                await restarted.idle()
                assert (await project.run(run_id))["status"] == "awaiting_approval"

    asyncio.run(scenario())


def test_a_step_fails_when_its_window_is_gone_for_too_long(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            run_id = await project.start(runner, UNPINNED)
            # A window that was silent long ago does not count against a new step.
            await age_window(project, "11 minutes")
            await sweep(runner)
            await runner.idle()
            assert (await project.run(run_id))["status"] == "running"

            await project.execute("UPDATE step_assignments SET created_at = now() - interval '11 minutes'")
            await open_window(project, "claude-code")
            await sweep(runner)
            await runner.idle()
            assert (await project.run(run_id))["status"] == "running"

            await age_window(project, "11 minutes")
            await sweep(runner)
            await runner.idle()
            run = await project.run(run_id)
            assert (run["status"], run["error"]) == ("failed", f'"Work" failed: {OFFLINE}')
            assert await assignments(project, run_id) == [("work-1", "execute", "claude-code", "cancelled")]

    asyncio.run(scenario())


def test_windows_that_are_long_gone_are_forgotten(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            await open_window(project, "copilot", client_id=OTHER_WINDOW)
            await age_window(project, "25 hours", OTHER_WINDOW)
            await sweep(runner)
            async with project.engine.connect() as connection:
                left = (await connection.execute(text("SELECT client_id FROM harness_windows"))).scalars().all()
            assert left == [WINDOW]

    asyncio.run(scenario())


def test_a_try_of_a_benchmark_waits_for_nobody_and_gets_nothing_that_knows_the_solution(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, service(database) as runner:
            command = {"name": "Unit", "runner": "vitest", "command": "npm test"}
            settings = json.dumps({"testing": {"commands": [command]}})
            await project.execute("UPDATE projects SET settings = cast(:settings AS jsonb)", settings=settings)
            run_id = await project.request(runner, PLANNED, story_id=None, prompt="Fix the login", purpose="benchmark")
            await runner.claim(run_id, WINDOW)
            await runner.idle()

            plan = (await take(project, runner, run_id))["assignment"]
            assert (plan["phase"], plan["task"], plan["toolGroups"]) == ("plan", "Fix the login", ["run"])
            assert "context" not in plan
            await hand_in(project, runner, run_id, plan["id"], {"plan": "Close the pool"})

            work = (await take(project, runner, run_id))["assignment"]
            assert (work["phase"], work["approvedPlan"]) == ("execute", "Close the pool")
            assert work["toolGroups"] == ["run", "debug"]
            assert "context" not in work
            await hand_in(project, runner, run_id, work["id"], DONE_WORK)

            run = await project.run(run_id)
            assert (run["status"], run["purpose"], run["pending_approval"]) == ("completed", "benchmark", None)
            assert ("approval.decided", "work-1") in await project.events(run_id)
            again = RetryRequest(run_id, "work-1")
            assert await refusal(runner.retry(project.user_id, again)) == (409, "benchmark_run")

    asyncio.run(scenario())


def test_a_step_gets_the_settings_of_the_workflow_and_an_error_lets_the_run_go_on(database: str) -> None:
    async def scenario() -> None:
        settings = {"tools": ["read_files"], "model": "m", "maxTurns": 3, "onError": "continue"}
        spec = in_a_row(
            agent("try", prompt="Look at {{ input }}", **settings),
            agent("after", prompt="It {{ try.status }}: {{ try.error }}"),
        )
        async with project_in(database) as project, service(database) as runner:
            with pytest.raises(HttpError) as caught:
                await project.request(runner, spec)
            assert caught.value.code == "invalid_workflow"
            assert caught.value.details[0]["code"] == "unknown_tool"  # type: ignore[index]
            await project.execute("UPDATE agents SET tools = '{read_files,edit_files}'")

            run_id = await project.start(runner, spec)
            first = (await take(project, runner, run_id))["assignment"]
            assert first["task"].startswith("Look at DEMO-1: Login")
            given = {name: first[name] for name in ("tools", "model", "maxTurns", "goesOn")}
            assert given == {"tools": ["read_files"], "model": "m", "maxTurns": 3, "goesOn": True}
            await hand_in(project, runner, run_id, first["id"], {"error": "No disk", "checks": CHECKS})

            second = (await take(project, runner, run_id))["assignment"]
            assert second["task"].startswith("It failed:") and "No disk" in second["task"]
            assert not {"tools", "model", "maxTurns", "goesOn"} & second.keys()
            await hand_in(project, runner, run_id, second["id"], DONE_WORK)
            assert (await project.run(run_id))["status"] == "completed"
            assert await project.steps(run_id) == [("try-1", "failed"), ("after-1", "succeeded")]

            # What it changed is not known without the checks, so the rules stop the run.
            blind = await project.start(runner, spec)
            first = (await take(project, runner, blind))["assignment"]
            await hand_in(project, runner, blind, first["id"], {"error": "No disk"})
            assert (await project.run(blind))["status"] == "failed"
            assert await project.steps(blind) == [("try-1", "blocked")]

    asyncio.run(scenario())
