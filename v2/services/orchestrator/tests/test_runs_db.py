"""The lifecycle of runs in a real Postgres: what people do, what a restart does, and what the sweeper does."""

import asyncio
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
from langgraph.types import Command
from live_runs import WINDOW, Hooks, Project, Reports, process, project_in
from sqlalchemy import text
from workflow_specs import agent, in_a_row, node, put, when, workflow

from app.errors import HttpError
from app.runs.runner import DIED, EXPIRED, Runner, RunRequest
from app.runs.sweeper import SWEEP_LOCK, sweep
from app.workflows.spec import WorkflowSpec

ASK = node("ask", "approval", question="Merge it?")
GATE = node("gate", "gate")
APPROVAL = in_a_row(ASK, put("after"))
HARNESS = in_a_row(agent("work"))
GATED = in_a_row(put("before"), GATE)
# A person and a gate, or a harness and a gate, at the same time.
BESIDE_GATE = workflow([ASK, GATE], "start ask done", "start gate done")


async def refusal(action: Any) -> str:
    with pytest.raises(HttpError) as caught:
        await action
    assert caught.value.status in (404, 409)
    return caught.value.code


async def decide(project: Project, runner: Runner, run_id: str, approved: bool = True, step: str = "ask-1") -> None:
    await runner.decide(project.user_id, run_id, step, approved, None if approved else "Too risky")
    await runner.idle()


# Starting


def test_a_run_goes_from_request_to_completed(database: str) -> None:
    async def scenario() -> None:
        reports = Reports()
        async with project_in(database) as project, process(database, reports=reports) as runner:
            run_id = await project.request(runner, APPROVAL, model="opus")
            run = await project.run(run_id)
            assert (run["status"], run["driver"], run["workflow_name"]) == ("requested", "orchestrator", "Delivery")
            assert (run["user_id"], run["model"], run["workflow_version"]) == (project.user_id, "opus", 1)
            assert run["spec_snapshot"]["nodes"][0]["id"] == "ask"

            await runner.claim(run_id, WINDOW)
            run = await project.run(run_id)
            assert run["client_id"] == WINDOW and run["claimed_at"] and run["started_at"]
            await runner.idle()
            run = await project.run(run_id)
            assert run["status"] == "awaiting_approval"
            assert run["pending_approval"] == {
                "stepId": "ask-1",
                "kind": "approval",
                "question": "Merge it?",
                "context": None,
            }
            assert await project.checkpoints(run_id) > 0

            await decide(project, runner, run_id)
            run = await project.run(run_id)
            assert (run["status"], run["error"], run["pending_approval"]) == ("completed", None, None)
            assert run["finished_at"]
            assert await project.steps(run_id) == [("ask-1", "succeeded"), ("after-1", "succeeded")]
            assert await project.events(run_id) == [
                ("step.started", "ask-1"),
                ("approval.requested", "ask-1"),
                ("approval.decided", "ask-1"),
                ("step.completed", "ask-1"),
                ("step.started", "after-1"),
                ("step.completed", "after-1"),
            ]
            assert await project.checkpoints(run_id) == 0
            assert await project.activity() == [
                ("run_started", project.user_id, None),
                ("run_finished", None, "completed"),
            ]
            assert reports.of_runs == ["awaiting_approval", "completed"]
            assert {change.step_id for change in reports.sent} == {"ask-1", "after-1", None}

    asyncio.run(scenario())


def test_what_cannot_start(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            blocked = await project.add_story(2, is_blocked=True)
            done = await project.add_story(3, status="done")
            other = await project.add_story(4)
            task = await project.add_task(other)
            nowhere = "00000000-0000-4000-8000-000000000000"
            assert await refusal(project.request(runner, APPROVAL, story_id=blocked)) == "story_blocked"
            assert await refusal(project.request(runner, APPROVAL, story_id=done)) == "story_done"
            assert await refusal(project.request(runner, APPROVAL, story_id=nowhere)) == "not_found"
            assert await refusal(project.request(runner, APPROVAL, task_id=task)) == "not_found"
            assert await refusal(project.request(runner, APPROVAL, story_id=None, task_id=task)) == "not_found"

            with pytest.raises(HttpError) as caught:
                await project.request(runner, in_a_row(agent("work", agentSlug="ghost")))
            assert (caught.value.status, caught.value.code) == (409, "invalid_workflow")
            assert [(problem["code"], problem["nodeId"]) for problem in caught.value.details] == [
                ("unknown_agent", "work")
            ]
            assert await refusal(project.request(runner, {"specVersion": 2})) == "invalid_workflow"
            await project.execute("UPDATE project_agents SET enabled = false")
            assert await refusal(project.request(runner, HARNESS)) == "invalid_workflow"

            # A workflow of another project.
            workflow_id = await project.add_workflow(APPROVAL)
            await project.execute(
                "WITH other AS (INSERT INTO projects (org_id, key, name) SELECT org_id, 'OTHER', 'Other' FROM projects"
                " RETURNING id) UPDATE workflows SET project_id = other.id FROM other WHERE workflows.id = :id",
                id=workflow_id,
            )
            request = RunRequest(project.id, workflow_id, "copilot", prompt="Fix it")
            assert await refusal(runner.request(project.user_id, request)) == "not_found"
            assert await project.activity() == []

    asyncio.run(scenario())


def test_the_first_agent_gets_the_story_the_task_and_the_prompt(database: str) -> None:
    async def scenario() -> None:
        hooks = Hooks()
        async with project_in(database) as project, process(database, hooks) as runner:
            criteria = [{"id": "1", "text": "Shows an error", "met": False}]
            story = await project.add_story(2, description="People sign in.", acceptance_criteria=criteria)
            task = await project.add_task(story)
            whole = await project.request(runner, HARNESS, story_id=story, task_id=task, prompt="Keep it small")
            quick = await project.request(runner, HARNESS, story_id=None, prompt="Fix the typo")
            for run_id in (whole, quick):
                await runner.claim(run_id, WINDOW)
                await runner.idle()
            assert [request.task for request in hooks.requests] == [
                "DEMO-2: Login\n\nPeople sign in.\n\nAcceptance criteria:\n- Shows an error\n\n"
                "Work only on task 1: Form\n\nWith two fields\n\nAdditional instructions:\nKeep it small",
                "Fix the typo",
            ]
            assert [request.harness for request in hooks.requests] == ["claude-code", "claude-code"]

    asyncio.run(scenario())


# Claiming


def test_only_one_window_gets_a_run(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as one, process(database) as two:
            run_id = await project.request(one, APPROVAL)
            answers = await asyncio.gather(
                one.claim(run_id, WINDOW), two.claim(run_id, "window-5678"), return_exceptions=True
            )
            [refused] = [answer for answer in answers if answer is not None]
            assert isinstance(refused, HttpError) and refused.code == "other_window"
            await asyncio.gather(one.idle(), two.idle())

            window = (await project.run(run_id))["client_id"]
            await one.claim(run_id, window)  # Asked again, for example after a lost answer.
            assert (await project.run(run_id))["status"] == "awaiting_approval"
            assert await project.steps(run_id) == [("ask-1", "running")]

            meant = await project.request(one, APPROVAL, client_id="window-5678")
            assert await refusal(one.claim(meant, WINDOW)) == "other_window"
            await one.cancel(project.user_id, meant, None)
            assert await refusal(one.claim(meant, "window-5678")) == "run_ended"
            assert await refusal(one.claim("00000000-0000-4000-8000-000000000000", WINDOW)) == "not_found"

    asyncio.run(scenario())


def test_a_request_expires_after_two_minutes(database: str) -> None:
    async def scenario() -> None:
        reports = Reports()
        async with project_in(database) as project, process(database, reports=reports) as runner:
            claimed, swept, fresh = [await project.request(runner, APPROVAL) for _ in range(3)]
            for run_id in (claimed, swept):
                await project.execute(
                    "UPDATE runs SET created_at = now() - interval '121 seconds' WHERE id = :id", id=run_id
                )
            await project.execute(
                "UPDATE runs SET created_at = now() - interval '110 seconds' WHERE id = :id", id=fresh
            )
            # The sweeper has not come by yet.
            assert await refusal(runner.claim(claimed, WINDOW)) == "run_expired"
            await sweep(runner)
            await sweep(runner)
            for run_id in (claimed, swept):
                run = await project.run(run_id)
                assert (run["status"], run["error"]) == ("expired", EXPIRED)
            assert await refusal(runner.claim(swept, WINDOW)) == "run_expired"
            assert (await project.run(fresh))["status"] == "requested"
            assert reports.of_runs == ["expired", "expired"]

    asyncio.run(scenario())


# Deciding


def test_a_rejection_ends_the_run(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.start(runner, APPROVAL)
            await decide(project, runner, run_id, approved=False)
            run = await project.run(run_id)
            assert (run["status"], run["error"]) == ("failed", '"Ask" was rejected: Too risky')
            assert await project.steps(run_id) == [("ask-1", "blocked")]
            async with project.engine.connect() as connection:
                approval = (await connection.execute(text("SELECT approval FROM run_steps"))).scalar_one()
            assert approval == {"approved": False, "comment": "Too risky", "decidedBy": project.user_id}

    asyncio.run(scenario())


def test_a_decision_counts_once_and_only_for_its_step(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as one, process(database) as two:
            run_id = await project.request(one, APPROVAL)
            assert await refusal(decide(project, one, run_id)) == "not_waiting"
            await one.claim(run_id, WINDOW)
            await one.idle()
            assert await refusal(decide(project, one, run_id, step="ask-2")) == "not_waiting"
            answers = await asyncio.gather(
                decide(project, one, run_id), decide(project, two, run_id, approved=False), return_exceptions=True
            )
            [refused] = [answer for answer in answers if answer is not None]
            assert isinstance(refused, HttpError) and refused.code in ("not_waiting", "run_ended")
            assert (await project.events(run_id)).count(("approval.decided", "ask-1")) == 1
            assert await refusal(decide(project, one, run_id)) == "run_ended"

    asyncio.run(scenario())


def test_two_people_can_be_asked_at_the_same_time(database: str) -> None:
    async def scenario() -> None:
        both = workflow([ASK, node("other", "approval", question="Ship it?")], "start ask done", "start other done")
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.start(runner, both)
            asked = []
            for _ in range(2):
                run = await project.run(run_id)
                assert run["status"] == "awaiting_approval"
                asked.append(run["pending_approval"]["stepId"])
                await decide(project, runner, run_id, step=asked[-1])
            assert sorted(asked) == ["ask-1", "other-1"]
            assert (await project.run(run_id))["status"] == "completed"

    asyncio.run(scenario())


# Harnesses


def test_a_harness_step_waits_and_goes_on_with_its_result(database: str) -> None:
    async def scenario() -> None:
        hooks = Hooks()
        spec = in_a_row(agent("work", plan=True))
        async with project_in(database) as project, process(database, hooks) as runner:
            run_id = await project.start(runner, spec)
            run = await project.run(run_id)
            assert (run["status"], run["pending_approval"]) == ("running", None)
            await sweep(runner)  # It waits, so it is not an orphan.
            assert (await project.run(run_id))["status"] == "running"

            await runner.resume_step(run_id, "work-1", "plan", {"plan": "Do it", "tokensIn": 5, "tokensOut": 2})
            await runner.idle()
            run = await project.run(run_id)
            assert run["pending_approval"]["context"] == "Do it"
            assert (run["pending_approval"]["kind"], run["tokens_in"], run["tokens_out"]) == ("plan", 5, 2)
            again = runner.resume_step(run_id, "work-1", "plan", {"plan": "Other"})
            assert await refusal(again) == "not_waiting"

            await decide(project, runner, run_id, step="work-1")
            result = {
                "output": "Done",
                "model": "opus",
                "skillsUsed": [{"slug": "tdd", "evidence": "observed"}],
                "changedFiles": ["a.py"],
                "toolCalls": 3,
                "tokensIn": 7,
                "tokensOut": 1,
            }
            await runner.resume_step(run_id, "work-1", "execute", result)
            await runner.idle()
            run = await project.run(run_id)
            assert (run["status"], run["tokens_in"], run["tokens_out"]) == ("completed", 12, 3)
            assert [request.phase for request in hooks.requests] == ["plan", "execute"]
            async with project.engine.connect() as connection:
                step = (await connection.execute(text("SELECT * FROM run_steps"))).mappings().one()
            assert (step["output"], step["plan"], step["changed_files"]) == ("Done", "Do it", ["a.py"])
            assert (step["skills_used"], step["tool_calls"]) == (result["skillsUsed"], 3)
            assert await refusal(runner.resume_step(run_id, "work-1", "execute", result)) == "run_ended"

    asyncio.run(scenario())


def test_a_step_keeps_which_instructions_its_agent_had(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:

            async def version() -> str | None:
                run_id = await project.start(runner, HARNESS)
                query = text("SELECT agent_version FROM run_steps WHERE run_id = :id")
                async with project.engine.connect() as connection:
                    found: str | None = (await connection.execute(query, {"id": run_id})).scalar_one()
                return found

            first = await version()
            assert first is not None and await version() == first
            await project.execute("UPDATE agents SET description = 'Other words about it'")
            assert await version() == first
            await project.execute("UPDATE agents SET instructions = 'Write the test first.'")
            assert await version() not in (None, first)

    asyncio.run(scenario())


def test_a_failure_ends_the_run_although_another_branch_waits(database: str) -> None:
    async def scenario() -> None:
        spec = workflow([ASK, agent("work")], "start ask done", "start work done")
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.start(runner, spec)
            await runner.resume_step(run_id, "work-1", "execute", {"error": "No tests"})
            await runner.idle()
            run = await project.run(run_id)
            assert (run["status"], run["error"]) == ("failed", '"Work" failed: No tests')
            assert run["pending_approval"] is None
            assert sorted(await project.steps(run_id)) == [("ask-1", "skipped"), ("work-1", "failed")]
            assert await project.checkpoints(run_id) == 0

    asyncio.run(scenario())


# Cancelling


def test_a_waiting_run_can_be_cancelled(database: str) -> None:
    async def scenario() -> None:
        reports = Reports()
        async with project_in(database) as project, process(database, reports=reports) as runner:
            run_id = await project.start(runner, APPROVAL)
            await runner.cancel(project.user_id, run_id, "Changed my mind")
            run = await project.run(run_id)
            assert (run["status"], run["error"], run["pending_approval"]) == ("cancelled", "Changed my mind", None)
            await runner.idle()
            assert await project.checkpoints(run_id) == 0
            assert await project.steps(run_id) == [("ask-1", "skipped")]
            assert (await project.events(run_id))[-1] == ("step.completed", "ask-1")
            assert (await project.activity())[-1] == ("run_finished", project.user_id, "cancelled")
            assert await refusal(runner.cancel(project.user_id, run_id, None)) == "run_ended"
            assert await refusal(decide(project, runner, run_id)) == "run_ended"

            unclaimed = await project.request(runner, APPROVAL)
            await runner.cancel(project.user_id, unclaimed, None)
            assert (await project.run(unclaimed))["status"] == "cancelled"

    asyncio.run(scenario())


@pytest.mark.parametrize("elsewhere", [False, True], ids=["same process", "another process"])
def test_a_run_can_be_cancelled_while_it_is_driven(database: str, elsewhere: bool) -> None:
    async def scenario() -> None:
        hooks = Hooks()
        async with project_in(database) as project, process(database, hooks) as driver, process(database) as other:
            run_id = await project.start(driver, in_a_row(GATE, put("after")), wait=False)
            await hooks.at_gate.wait()
            await (other if elsewhere else driver).cancel(project.user_id, run_id, None)
            assert (await project.run(run_id))["status"] == "cancelled"
            if elsewhere:
                hooks.open_gate.set()
            async with asyncio.timeout(30):
                await asyncio.gather(driver.idle(), other.idle())
            assert (await project.run(run_id))["status"] == "cancelled"
            assert ("after-1", "succeeded") not in await project.steps(run_id)
            assert await project.checkpoints(run_id) == 0

    asyncio.run(scenario())


# Restarts


def test_a_waiting_run_survives_a_restart(database: str) -> None:
    async def scenario() -> None:
        hooks = Hooks()
        hooks.open_gate.set()
        spec = in_a_row(GATE, ASK, agent("work"))
        async with project_in(database) as project:
            async with process(database, hooks) as before:
                run_id = await project.start(before, spec)
            history = await project.events(run_id)

            reports = Reports()
            async with process(database, hooks, reports) as after:
                await sweep(after)
                assert (await project.run(run_id))["status"] == "awaiting_approval"
                assert await project.events(run_id) == history
                assert reports.sent == []
                await decide(project, after, run_id)

            async with process(database, hooks) as last:
                await sweep(last)
                await last.resume_step(run_id, "work-1", "execute", {"output": "Done"})
                await last.idle()
            assert (await project.run(run_id))["status"] == "completed"
            assert await project.steps(run_id) == [
                ("gate-1", "succeeded"),
                ("ask-1", "succeeded"),
                ("work-1", "succeeded"),
            ]
            assert (hooks.gates, len(hooks.requests)) == (1, 1)

    asyncio.run(scenario())


def test_the_status_follows_the_checkpoints_after_a_restart(database: str) -> None:
    """The process died after it saved a checkpoint and before it wrote the status, or the other way round."""

    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.start(runner, APPROVAL)
            await project.execute("UPDATE runs SET status = 'running', pending_approval = null")
            await sweep(runner)
            run = await project.run(run_id)
            assert (run["status"], run["pending_approval"]["stepId"]) == ("awaiting_approval", "ask-1")

            graph = runner._graph(await runner._run(run_id))
            snapshot = await graph.aget_state({"configurable": {"thread_id": run_id}})
            await graph.ainvoke(
                Command(resume={snapshot.interrupts[0].id: {"approved": True}}),
                {"configurable": {"thread_id": run_id}},
                durability="sync",
            )
            await sweep(runner)
            assert (await project.run(run_id))["status"] == "completed"
            assert await project.steps(run_id) == [("ask-1", "succeeded"), ("after-1", "succeeded")]

    asyncio.run(scenario())


def start_dying_run(database: str, run_id: str) -> subprocess.Popen[bytes]:
    """Not a subprocess of asyncio: on Windows, the event loop that psycopg needs has none."""
    script = Path(__file__).with_name("dying_run.py")
    return subprocess.Popen([sys.executable, str(script), database, run_id], stdout=subprocess.PIPE)


@pytest.mark.parametrize("spec", [GATED, BESIDE_GATE], ids=["alone", "beside a branch that waits"])
def test_a_run_whose_process_was_killed_fails_once(database: str, spec: WorkflowSpec) -> None:
    async def scenario() -> None:
        reports = Reports()
        async with (
            project_in(database) as project,
            process(database, reports=reports) as one,
            process(database, reports=reports) as two,
        ):
            run_id = await project.request(one, spec)
            waiting = await project.start(one, APPROVAL)
            reports.sent.clear()
            victim = start_dying_run(database, run_id)
            try:
                assert victim.stdout is not None
                async with asyncio.timeout(60):
                    assert (await asyncio.to_thread(victim.stdout.readline)).strip() == b"in the gate"
                await sweep(one)  # Somebody is working on it, so it is left alone.
                assert (await project.run(run_id))["status"] == "running"
            finally:
                victim.kill()
                victim.communicate()

            async with asyncio.timeout(30):  # Postgres notices the closed connection a moment later.
                while (await project.run(run_id))["status"] == "running":
                    await asyncio.gather(one.recover(run_id), two.recover(run_id))
            await asyncio.gather(sweep(one), sweep(two))
            run = await project.run(run_id)
            assert (run["status"], run["error"]) == ("failed", DIED)
            assert reports.of_runs == ["failed"]
            assert await project.checkpoints(run_id) == 0
            assert (await project.activity()).count(("run_finished", None, "failed")) == 1
            assert "running" not in dict(await project.steps(run_id)).values()
            assert (await project.run(waiting))["status"] == "awaiting_approval"

    asyncio.run(scenario())


def test_a_run_without_a_checkpoint_fails(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.request(runner, APPROVAL)
            await project.execute("UPDATE runs SET status = 'running'")
            await sweep(runner)
            run = await project.run(run_id)
            assert (run["status"], run["error"]) == ("failed", DIED)

    asyncio.run(scenario())


def test_an_unexpected_error_fails_the_run_without_its_details(database: str) -> None:
    async def scenario() -> None:
        # A failure of the workflow says why. An error of the service does not.
        spec = workflow([put("x"), when("never", "Local.X = 'y'")], "start x never done")
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.start(runner, spec)
            assert "No condition" in (await project.run(run_id))["error"]

            broken = await project.request(runner, APPROVAL)
            runner.saver.aput = _explode  # type: ignore[method-assign]
            await runner.claim(broken, WINDOW)
            await runner.idle()
            run = await project.run(broken)
            assert run["status"] == "failed"
            assert "secret" not in run["error"]

    asyncio.run(scenario())


async def _explode(*_args: Any, **_kwargs: Any) -> Any:
    raise RuntimeError("secret detail")


# The sweeper


def test_leftover_checkpoints_are_deleted(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            ended, deleted, waiting = [await project.start(runner, APPROVAL) for _ in range(3)]
            await project.execute("UPDATE runs SET status = 'failed' WHERE id = :id", id=ended)
            await project.execute("DELETE FROM runs WHERE id = :id", id=deleted)
            await sweep(runner)
            assert await project.checkpoints(ended) == 0
            assert await project.checkpoints(deleted) == 0
            assert await project.checkpoints(waiting) > 0
            assert await project.steps(ended) == [("ask-1", "running")]  # Only the checkpoints are its business.

    asyncio.run(scenario())


def test_the_sweeper_leaves_the_runs_of_others_alone(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner, process(database) as other:
            extension = await project.request(runner, APPROVAL)
            await project.execute(
                "UPDATE runs SET driver = 'extension', status = 'running', created_at = now() - interval '1 day'"
            )
            stale = await project.request(runner, APPROVAL)
            await project.execute("UPDATE runs SET created_at = now() - interval '1 day' WHERE id = :id", id=stale)
            async with other.locks.hold(SWEEP_LOCK):
                await sweep(runner)
            assert (await project.run(stale))["status"] == "requested"
            await sweep(runner)
            assert (await project.run(stale))["status"] == "expired"
            assert (await project.run(extension))["status"] == "running"
            assert await refusal(runner.cancel(project.user_id, extension, None)) == "not_found"

    asyncio.run(scenario())


def test_one_bad_run_does_not_stop_the_sweep(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            bad = await project.start(runner, APPROVAL)
            dead = await project.request(runner, APPROVAL)
            await project.execute("UPDATE runs SET spec_snapshot = '{}' WHERE id = :id", id=bad)
            await project.execute("UPDATE runs SET status = 'running' WHERE id = :id", id=dead)
            await sweep(runner)
            assert (await project.run(bad))["status"] == "failed"
            assert (await project.run(dead))["status"] == "failed"

    asyncio.run(scenario())


# Checkpoints and locks


def test_the_checkpoint_tables_are_in_their_own_schema(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project:
            async with process(database), process(database):
                pass
            opened = [process(database) for _ in range(3)]
            await asyncio.gather(*(each.__aenter__() for each in opened))
            for each in opened:
                await each.__aexit__(None, None, None)
            query = "SELECT table_schema, table_name FROM information_schema.tables WHERE table_name LIKE 'checkpoint%'"
            async with project.engine.connect() as connection:
                found = [tuple(row) for row in await connection.execute(text(query))]
            assert sorted(found) == [
                ("orchestrator", name)
                for name in ("checkpoint_blobs", "checkpoint_migrations", "checkpoint_writes", "checkpoints")
            ]

    asyncio.run(scenario())


def test_a_lock_has_one_holder_and_is_freed(database: str) -> None:
    async def scenario() -> None:
        async with process(database) as one, process(database) as two:
            async with one.locks.hold("a"):
                async with two.locks.try_hold("a") as free, two.locks.try_hold("b") as other:
                    assert (free, other) == (False, True)
                with pytest.raises(HttpError) as caught:
                    async with two.locks.hold("a", 0.2):
                        pass
                assert (caught.value.status, caught.value.code) == (503, "run_busy")
            with pytest.raises(RuntimeError):
                async with one.locks.hold("a"):
                    raise RuntimeError
            async with two.locks.try_hold("a") as free:
                assert free

    asyncio.run(scenario())


def test_more_runs_than_connections(database: str) -> None:
    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            run_ids = await asyncio.gather(*(project.request(runner, APPROVAL) for _ in range(30)))
            await asyncio.gather(*(runner.claim(run_id, WINDOW) for run_id in run_ids))
            await runner.idle()
            await asyncio.gather(*(decide(project, runner, run_id) for run_id in run_ids))
            assert {(await project.run(run_id))["status"] for run_id in run_ids} == {"completed"}

    asyncio.run(scenario())


# Where exactly a process can stop


def test_a_process_that_stops_between_two_steps_does_not_complete_the_run(database: str) -> None:
    """The result of a step is saved, but not yet the checkpoint that says what comes next."""

    async def scenario() -> None:
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.request(runner, in_a_row(put("one"), put("two")))
            save = runner.saver.aput
            saved = 0

            async def stop_after_the_first_step(*args: Any) -> Any:
                nonlocal saved
                saved += 1
                if saved > 2:  # The input and the checkpoint before the first step.
                    raise asyncio.CancelledError
                return await save(*args)

            runner.saver.aput = stop_after_the_first_step  # type: ignore[assignment]
            await runner.claim(run_id, WINDOW)
            await runner.idle()
            assert (await project.run(run_id))["status"] == "running"
            await sweep(runner)
            run = await project.run(run_id)
            assert (run["status"], run["error"]) == ("failed", DIED)

    asyncio.run(scenario())


def test_a_join_that_waits_for_a_person_is_not_a_dead_run(database: str) -> None:
    async def scenario() -> None:
        spec = workflow(
            [ASK, put("first"), put("second"), put("after")],
            "start ask after done",
            "start first second after",
        )
        async with project_in(database) as project, process(database) as runner:
            run_id = await project.start(runner, spec)
            await sweep(runner)
            assert (await project.run(run_id))["status"] == "awaiting_approval"
            await decide(project, runner, run_id)
            assert (await project.run(run_id))["status"] == "completed"
            assert [status for _, status in await project.steps(run_id)] == ["succeeded"] * 4

    asyncio.run(scenario())
