"""Trying again from a step of an earlier run, in a real Postgres."""

import asyncio
from typing import Any, Literal

import pytest
from live_runs import WINDOW, Hooks, Project, process, project_in
from workflow_specs import agent, in_a_row, node, otherwise, put, when, workflow

from app.errors import HttpError
from app.harness.assignments import HarnessHooks
from app.runs.retry import RetryRequest
from app.runs.runner import Runner
from app.workflows.compiler import GateRequest, Verdict

ASK = node("ask", "approval", question="Merge it?")
ROW = in_a_row(agent("plan", plan=True), agent("build", outputVar="Local.Build"), agent("review"))


async def answer(runner: Runner, run_id: str, step: str, **result: Any) -> None:
    phase: Literal["plan", "execute"] = "plan" if "plan" in result else "execute"
    await runner.resume_step(run_id, step, phase, result)
    await runner.idle()


async def retry(project: Project, runner: Runner, run_id: str, step: str, **more: Any) -> str:
    """The new run, as far as it gets without an answer."""
    new = await runner.retry(project.user_id, RetryRequest(run_id, step, **more))
    await runner.claim(new, WINDOW)
    await runner.idle()
    return new


async def refusal(action: Any) -> str:
    with pytest.raises(HttpError) as caught:
        await action
    return caught.value.code


async def failed_review(project: Project, runner: Runner) -> str:
    run_id = await project.start(runner, ROW)
    await answer(runner, run_id, "plan-1", plan="My plan", tokensIn=5)
    await runner.decide(project.user_id, run_id, "plan-1", True, None)
    await runner.idle()
    await answer(runner, run_id, "plan-1", output="Planned", changedFiles=["a.md"], tokensIn=7)
    await answer(runner, run_id, "build-1", output="Built", tokensIn=9)
    await answer(runner, run_id, "review-1", error="It removes a check")
    return run_id


def test_the_steps_before_are_taken_over_and_not_done_again(database: str) -> None:
    async def scenario() -> None:
        hooks = Hooks()
        async with project_in(database) as project, process(database, hooks) as runner:
            first = await failed_review(project, runner)
            assert (await project.run(first))["status"] == "failed"
            hooks.requests.clear()

            second = await retry(project, runner, first, "review-1", instruction="Keep the check", model="other")
            run = await project.run(second)
            assert (str(run["parent_run_id"]), run["from_step_id"], run["model"]) == (first, "review-1", "other")
            assert (run["story_id"], run["status"], run["tokens_in"]) == (project.story_id, "running", 0)
            # Only the step it starts at reached a harness, with the work of the one before and the instruction.
            [request] = hooks.requests
            assert request.step_id == "review-1"
            assert request.task.startswith("Built\n\n") and request.task.endswith("Keep the check")
            assert await project.steps(second) == [
                ("plan-1", "succeeded"),
                ("build-1", "succeeded"),
                ("review-1", "running"),
            ]
            assert await project.events(second) == [
                ("step.taken_over", "plan-1"),
                ("step.taken_over", "build-1"),
                ("step.started", "review-1"),
            ]
            async with project.engine.connect() as connection:
                from sqlalchemy import select

                from app.db.tables import run_steps

                query = select(run_steps).where(run_steps.c.run_id == second).order_by(run_steps.c.seq)
                plan, _, review = (await connection.execute(query)).mappings().all()
            assert str(plan["taken_from_run_id"]) == first and review["taken_from_run_id"] is None
            assert (plan["plan"], plan["output"], plan["approval"]) == ("My plan", "Planned", None)

            # The third run says who really did the step.
            await answer(runner, second, "review-1", error="Still wrong")
            assert await refusal(runner.retry(project.user_id, RetryRequest(second, "build-1"))) == "step_taken_over"
            third = await retry(project, runner, second, "review-1")
            await answer(runner, third, "review-1", output="Fine")
            assert (await project.run(third))["status"] == "completed"
            async with project.engine.connect() as connection:
                query = select(run_steps.c.taken_from_run_id).where(
                    run_steps.c.run_id == third, run_steps.c.step_id == "build-1"
                )
                assert str((await connection.execute(query)).scalar_one()) == first

    asyncio.run(scenario())


def test_an_approval_is_asked_for_again_and_the_budget_is_new(database: str) -> None:
    async def scenario() -> None:
        hooks = Hooks()
        spec = in_a_row(agent("build"), ASK, agent("ship"), agent("check"), maxSteps=4)
        async with project_in(database) as project, process(database, hooks) as runner:
            first = await project.start(runner, spec)
            await answer(runner, first, "build-1", output="Built")
            await runner.decide(project.user_id, first, "ask-1", True, None)
            await runner.idle()
            await answer(runner, first, "ship-1", output="Shipped")
            await answer(runner, first, "check-1", error="No")
            hooks.requests.clear()

            second = await retry(project, runner, first, "check-1")
            run = await project.run(second)
            assert run["status"] == "awaiting_approval"
            assert (run["pending_approval"]["stepId"], run["pending_approval"]["context"]) == ("ask-1", "Built")
            assert hooks.requests == []
            await runner.decide(project.user_id, second, "ask-1", True, None)
            await runner.idle()
            assert [request.step_id for request in hooks.requests] == ["check-1"]
            assert await project.steps(second) == [
                ("build-1", "succeeded"),
                ("ask-1", "succeeded"),
                ("ship-1", "succeeded"),
                ("check-1", "running"),
            ]

    asyncio.run(scenario())


class Strict(Hooks):
    """A gate that says no the first time."""

    async def evaluate_gate(self, request: GateRequest) -> Verdict:
        self.gates += 1
        findings = {"reason": "2 failed", "sessionId": None}
        return Verdict(True, "Good") if self.gates > 1 else Verdict(False, "Tests fail", findings=findings)


def test_it_goes_the_way_of_the_first_run_through_a_loop(database: str) -> None:
    async def scenario() -> None:
        hooks = Strict()
        spec = workflow(
            [
                agent("build"),
                node("gate", "gate", outputVar="Local.Gate"),
                when("good", "Local.Gate.pass = true"),
                otherwise("bad"),
                put("after", "Local.Seen", "Local.Gate.attempt"),
            ],
            "start build gate good after done",
            "gate bad build",
        )
        async with project_in(database) as project, process(database, hooks) as runner:
            first = await project.start(runner, spec)
            await answer(runner, first, "build-1", output="Built badly")
            await project.execute(
                "INSERT INTO run_evaluations (run_id, step_id, evaluator, pass, required, reason, details)"
                " VALUES (:id, 'gate-1', 'tests_pass', false, true, '2 failed', '{\"sessionId\": null}')",
                id=first,
            )
            await answer(runner, first, "build-2", error="Stuck")
            assert (await project.run(first))["status"] == "failed"
            hooks.requests.clear()

            second = await retry(project, runner, first, "build-2")
            assert hooks.gates == 1, "The gate of the first run is not asked again"
            [request] = hooks.requests
            assert (request.step_id, request.task) == ("build-2", "Built badly")
            assert request.findings == {"reason": "2 failed", "sessionId": None}
            await answer(runner, second, "build-2", output="Built well")
            assert (await project.run(second))["status"] == "completed"
            assert await project.steps(second) == [
                ("build-1", "succeeded"),
                ("gate-1", "succeeded"),
                ("build-2", "succeeded"),
                ("gate-2", "succeeded"),
                ("after-1", "succeeded"),
            ]

    asyncio.run(scenario())


def test_what_cannot_be_tried_again(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            nowhere = "00000000-0000-4000-8000-000000000000"
            run_id = await project.start(runner, in_a_row(put("first"), agent("build")))

            async def code(step: str = "build-1", of: str = run_id, **more: Any) -> str:
                return await refusal(runner.retry(project.user_id, RetryRequest(of, step, **more)))

            assert await code() == "run_active"
            await answer(runner, run_id, "build-1", error="No")
            assert await code(of=nowhere) == "not_found"
            assert await code("other-1") == "not_found"
            assert await code("first-1") == "not_agent_step"
            assert await code(harness="codex") == "missing_harnesses"
            await project.execute("UPDATE stories SET status = 'done'")
            assert await code() == "story_done"
            await project.execute("UPDATE stories SET status = 'ready'")
            await project.execute("UPDATE workflows SET spec = :spec", spec='{"nodes": []}')
            assert await code(workflow="current") == "step_gone"
            await project.execute("DELETE FROM workflows")
            assert await code(workflow="current") == "workflow_gone"
            # The first run has its own copy of the workflow.
            again = await runner.retry(project.user_id, RetryRequest(run_id, "build-1"))
            # It waits for longer than another run, because the window makes a folder first.
            await project.execute("UPDATE runs SET created_at = now() - interval '5 minutes' WHERE id = :id", id=again)
            await runner.claim(again, WINDOW)
            await runner.idle()
            assert (await project.run(again))["status"] == "running"

            late = await runner.retry(project.user_id, RetryRequest(run_id, "build-1"))
            await project.execute("DELETE FROM runs WHERE id = :id", id=run_id)
            assert await refusal(runner.claim(late, WINDOW)) == "parent_gone"

    asyncio.run(scenario())


def test_a_step_gets_the_tool_for_recordings_when_there_was_an_attempt(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project:
            hooks = lambda run_id: HarnessHooks(project.engine, run_id)  # noqa: E731
            async with process(database, hooks) as runner:

                async def groups(run_id: str) -> Any:
                    async with project.engine.connect() as connection:
                        from sqlalchemy import select

                        from app.db.tables import step_assignments

                        query = select(step_assignments.c.payload).where(step_assignments.c.run_id == run_id)
                        return (await connection.execute(query)).scalars().one().get("toolGroups")

                spec = in_a_row(agent("build"))
                first = await project.start(runner, spec)
                assert await groups(first) is None
                await answer(runner, first, "build-1", error="No")
                assert await groups(await project.start(runner, spec)) == ["run", "memory", "recordings"]
                alone = await project.request(runner, spec, story_id=None, prompt="Fix it")
                await runner.claim(alone, WINDOW)
                await runner.idle()
                assert await groups(alone) is None

    asyncio.run(scenario())


def test_a_step_that_failed_is_not_done_again_when_the_run_went_on_after_it(database: str) -> None:
    async def scenario() -> None:
        hooks = Hooks()
        spec = in_a_row(agent("lint", onError="continue"), agent("build"))
        async with project_in(database) as project, process(database, hooks) as runner:
            first = await project.start(runner, spec)
            await answer(runner, first, "lint-1", error="No linter")
            await answer(runner, first, "build-1", error="No compiler")
            assert (await project.run(first))["status"] == "failed"
            hooks.requests.clear()
            second = await retry(project, runner, first, "build-1")
            assert [request.step_id for request in hooks.requests] == ["build-1"]
            assert "No linter" in hooks.requests[0].task
            assert await project.steps(second) == [("lint-1", "failed"), ("build-1", "running")]

    asyncio.run(scenario())
