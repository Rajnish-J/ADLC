"""Moves runs from one status to the next, and drives their graphs.

Nothing about a run is only in memory. The graph stops at every wait and is saved, and an answer continues it, in this
process or another. Whoever drives a run holds its lock (app/runs/checkpoints.py), and an action that continues a run
takes the lock before it writes anything. So a run is never driven twice, and a free lock means that nobody drives it.

An action answers once its change is committed. The graph then goes on in the background.
"""

import asyncio
import logging
from collections.abc import Awaitable, Callable, Coroutine
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Literal

from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.types import Command, StateSnapshot
from pydantic import ValidationError
from sqlalchemy import RowMapping, func, insert, or_, select, update
from sqlalchemy.ext.asyncio import AsyncEngine

from app.db.tables import agents, project_agents, runs, stories, story_tasks, workflows
from app.environments.check import waits_for_environment
from app.errors import HttpError, conflict, not_found, unavailable
from app.harness.assignments import HarnessHooks
from app.harness.windows import require_allowed, require_harnesses, required_harnesses
from app.policies.decision import save_decision
from app.runs.checkpoints import Locks
from app.runs.notify import Notifier
from app.runs.retry import RetryRequest, find_start, taken_over, workflow_for
from app.runs.store import (
    ACTIVE,
    ENDED,
    UNCLAIMED,
    End,
    add_activity,
    end_run,
    find_run,
    is_stale,
    save_progress,
)
from app.runs.task import describe_task
from app.workflows.compiler import CompiledWorkflow, RunHooks, compile_workflow
from app.workflows.spec import parse_spec
from app.workflows.state import RunState, initial_state
from app.workflows.validate import validate_workflow

logger = logging.getLogger(__name__)

DEFAULT_HARNESS = "claude-code"
"""Only for a run without a harness, which the gateway never starts."""
DIED = "The orchestrator stopped while it worked on this run. Start it again."
CRASHED = "The orchestrator could not go on with this run because of an unexpected error."
EXPIRED = "No VS Code window picked this run up in time. Start it again."


@dataclass(frozen=True)
class RunRequest:
    project_id: str
    workflow_id: str
    harness: str
    story_id: str | None = None
    task_id: str | None = None
    prompt: str | None = None
    model: str | None = None
    client_id: str | None = None
    purpose: Literal["work", "benchmark"] = "work"
    """A try of a benchmark waits for no person."""


@dataclass(frozen=True)
class Look:
    """What the checkpoints say about a run that nobody drives."""

    kind: Literal["missing", "failed", "died", "waiting", "completed"]
    state: RunState | None = None
    question: dict[str, Any] | None = None
    """What a person has to decide, with the fields of PendingApprovalSchema."""
    waiting_steps: frozenset[str] = field(default_factory=frozenset)


def look(snapshot: StateSnapshot) -> Look:
    if not snapshot.values:
        return Look("missing")
    state: RunState = snapshot.values  # type: ignore[assignment]
    # A task is a graph node that was due. It is done when it has a result, and it waits when it has an interrupt.
    unfinished = [task for task in snapshot.tasks if task.result is None]
    asked = [item.value for task in unfinished for item in task.interrupts]
    waiting = frozenset(str(value["stepId"]) for value in asked)
    if state["failure"]:  # Also when a parallel branch still waits: its answer could not change anything.
        return Look("failed", state, waiting_steps=waiting)
    if not snapshot.tasks:
        return Look("completed", state)
    # Cut off: a node that was at work, or all nodes done but not what comes after them. `snapshot.next` leaves out
    # the nodes that are done, so it cannot tell the second case from the end of the graph.
    if not asked or any(not task.interrupts for task in unfinished):
        return Look("died", state, waiting_steps=waiting)
    order = {step["stepId"]: step["seq"] for step in state["steps"]}
    people = sorted(
        (value for value in asked if value["waitFor"] == "person"), key=lambda value: order.get(value["stepId"], 0)
    )
    asked_for = ("stepId", "kind", "question", "context", "answeredBy")
    question = {name: people[0][name] for name in asked_for if name in people[0]} if people else None
    return Look("waiting", state, question, waiting)


@dataclass(frozen=True)
class Drive:
    """A graph and what it goes on with."""

    graph: CompiledWorkflow
    given: RunState | Command[Any]


class Runner:
    def __init__(
        self,
        engine: AsyncEngine,
        saver: BaseCheckpointSaver[Any],
        locks: Locks,
        notifier: Notifier,
        hooks: Callable[[str], RunHooks] | None = None,
    ) -> None:
        self.engine = engine
        self.saver = saver
        self.locks = locks
        self.notifier = notifier
        self.hooks: Callable[[str], RunHooks] = hooks or (lambda run_id: HarnessHooks(engine, run_id))
        self._tasks: set[asyncio.Task[None]] = set()
        self._driving: dict[str, asyncio.Task[None]] = {}
        """By run: the task that holds its lock in this process."""

    # Actions

    async def request(self, user_id: str, request: RunRequest) -> str:
        """Creates a run that waits for a VS Code window. Gives its id."""
        async with self.engine.begin() as connection:
            workflow = (
                (
                    await connection.execute(
                        select(workflows).where(
                            workflows.c.id == request.workflow_id,
                            or_(workflows.c.project_id == request.project_id, workflows.c.project_id.is_(None)),
                        )
                    )
                )
                .mappings()
                .one_or_none()
            )
            if workflow is None:
                raise not_found("There is no such workflow.")
            if request.story_id is not None:
                await self._check_story(connection, request)
            elif request.task_id is not None:
                raise not_found("There is no such task.")
            return await self._create(
                connection,
                user_id,
                request,
                {
                    "workflow_id": workflow["id"],
                    "workflow_version": workflow["version"],
                    "workflow_name": workflow["name"],
                    "spec_snapshot": workflow["spec"],
                },
            )

    async def retry(self, user_id: str, retry: RetryRequest) -> str:
        """Creates a run that starts at a step of an earlier one, for the same work. Gives its id."""
        async with self.engine.begin() as connection:
            parent, step = await find_start(connection, retry)
            workflow = await workflow_for(connection, parent, step, retry.workflow)
            request = RunRequest(
                project_id=str(parent["project_id"]),
                workflow_id=str(parent["workflow_id"]),
                harness=retry.harness or parent["harness"] or DEFAULT_HARNESS,
                story_id=str(parent["story_id"]) if parent["story_id"] else None,
                task_id=str(parent["task_id"]) if parent["task_id"] else None,
                prompt=parent["prompt"],
                model=retry.model or parent["model"],
                client_id=retry.client_id,
            )
            if request.story_id is not None:
                await self._check_story(connection, request)
            link = {
                "parent_run_id": retry.run_id,
                "from_step_id": retry.step_id,
                "retry_instruction": retry.instruction,
            }
            return await self._create(connection, user_id, request, {**workflow, **link})

    @staticmethod
    async def _create(connection: Any, user_id: str, request: RunRequest, about: dict[str, Any]) -> str:
        """Adds the run once its workflow can run in the project. `about` has the columns of its workflow."""
        # An entry of the project comes before one of the platform, as in the extension, so it is the last one here.
        enabled = (
            select(agents.c.slug, agents.c.tools)
            .join(project_agents, project_agents.c.agent_id == agents.c.id)
            .where(project_agents.c.project_id == request.project_id, project_agents.c.enabled)
            .order_by(agents.c.source != "builtin")
        )
        spec = about["spec_snapshot"]
        _check_workflow(spec, {row.slug: row.tools for row in await connection.execute(enabled)})
        required = required_harnesses(parse_spec(spec), request.harness)
        await require_allowed(connection, request.project_id, required)
        waits = await waits_for_environment(connection, request.project_id, parse_spec(spec))
        await require_harnesses(connection, user_id, request.client_id, required, checks_environment=waits)
        values = {
            "project_id": request.project_id,
            "story_id": request.story_id,
            "task_id": request.task_id,
            "driver": "orchestrator",
            "origin": "web",
            "status": "requested",
            "user_id": user_id,
            "harness": request.harness,
            "model": request.model,
            "client_id": request.client_id,
            "prompt": request.prompt,
            "purpose": request.purpose,
            "environment_check": waits,
            **about,
        }
        run_id: str = (await connection.execute(insert(runs).values(values).returning(runs.c.id))).scalar_one()
        data = {"runId": run_id, "workflowName": about["workflow_name"]}
        await add_activity(connection, request.story_id, "run_started", user_id, data)
        return run_id

    @staticmethod
    async def _check_story(connection: Any, request: RunRequest) -> None:
        query = select(stories.c.status, stories.c.is_blocked).where(
            stories.c.id == request.story_id, stories.c.project_id == request.project_id
        )
        story = (await connection.execute(query)).mappings().one_or_none()
        if story is None:
            raise not_found("There is no such story.")
        if story["status"] == "done":
            raise conflict("story_done", "This story is done. Reopen it before you start a run.")
        if story["is_blocked"]:
            raise conflict("story_blocked", "This story is blocked. Unblock it before you start a run.")
        if request.task_id is not None:
            task = select(story_tasks.c.id).where(
                story_tasks.c.id == request.task_id, story_tasks.c.story_id == request.story_id
            )
            if (await connection.execute(task)).first() is None:
                raise not_found("There is no such task.")

    async def claim(self, run_id: str, client_id: str) -> None:
        """A VS Code window picks the run up, and its graph starts. The same window may ask again."""

        def is_repeat(run: RowMapping) -> bool:
            if run["client_id"] not in (None, client_id):
                raise conflict("other_window", "This run is for another VS Code window.")
            if run["status"] in ACTIVE:
                return True
            if run["status"] == "expired":
                raise conflict("run_expired", EXPIRED)
            if run["status"] not in UNCLAIMED:
                raise _ended(run)
            return False

        if is_repeat(await self._run(run_id)):  # Without waiting for the lock, which a drive can hold for long.
            return

        async def record() -> Drive | None:
            async with self.engine.begin() as connection:
                run = await find_run(connection, run_id, lock=True)
                if run is None:
                    raise _no_run()
                if is_repeat(run):
                    return None
                stale = await is_stale(connection, run)
                changes = await end_run(connection, run_id, End("expired", EXPIRED)) if stale else None
                if not stale:
                    harness = run["harness"] or DEFAULT_HARNESS
                    required = required_harnesses(parse_spec(run["spec_snapshot"]), harness)
                    await require_allowed(connection, run["project_id"], required)
                    waits = run["environment_check"]
                    await require_harnesses(connection, run["user_id"], client_id, required, checks_environment=waits)
                    retry = await taken_over(connection, run)
                    graph = self._graph(run, len(retry["steps"]) if retry else 0)
                    given = initial_state(await describe_task(connection, run_id), datetime.now(UTC), retry=retry)
                    await connection.execute(
                        update(runs)
                        .where(runs.c.id == run_id)
                        .values(
                            status="running",
                            client_id=client_id,
                            claimed_at=func.now(),
                            started_at=func.now(),
                            updated_at=func.now(),
                        )
                    )
            if stale:
                self.notifier.send(changes or [])
                raise conflict("run_expired", EXPIRED)
            return Drive(graph, given)

        await self._act(run_id, record)

    async def decide(
        self, user_id: str, run_id: str, step_id: str, approved: bool, comment: str | None, kind: str | None = None
    ) -> None:
        """A person approves or rejects what the run waits for. With `kind`, only when it still waits for that: a step
        can wait for its plan first, and for a rule later, which someone else may have to decide."""

        def check(run: RowMapping) -> None:
            if run["status"] in ENDED:
                raise _ended(run)
            question = run["pending_approval"]
            if run["status"] != "awaiting_approval" or not question or question["stepId"] != step_id:
                raise _not_waiting()
            if kind is not None and question["kind"] != kind:
                raise _not_waiting()

        check(await self._run(run_id))
        decision = {"approved": approved, "comment": comment, "decidedBy": user_id}

        async def record() -> Drive:
            async with self.engine.begin() as connection:
                run = await find_run(connection, run_id, lock=True)
                if run is None:
                    raise _no_run()
                check(run)
                asked = run["pending_approval"]["kind"]
                drive = await self._answer(run, decision, waitFor="person", stepId=step_id, kind=asked)
                if asked == "policy":
                    await save_decision(connection, run_id, step_id, approved=approved, user_id=user_id)
                await connection.execute(
                    update(runs)
                    .where(runs.c.id == run_id)
                    .values(status="running", pending_approval=None, updated_at=func.now())
                )
            return drive

        await self._act(run_id, record)

    async def resume_step(
        self, run_id: str, step_id: str, phase: Literal["plan", "execute"], result: dict[str, Any]
    ) -> None:
        """A harness hands in its result, as described at `RunHooks`."""

        async def record() -> Drive:
            run = await self._run(run_id)
            if run["status"] in ENDED:
                raise _ended(run)
            return await self._answer(run, result, waitFor="harness", stepId=step_id, phase=phase)

        await self._act(run_id, record)

    async def environment_checked(self, run_id: str, *, reason: str | None = None) -> None:
        """The run goes on, because its environment is ready. With a `reason` it ends, because nobody can fix it."""

        async def record() -> Drive:
            run = await self._run(run_id)
            if run["status"] in ENDED:
                raise _ended(run)
            answer = {"ready": True} if reason is None else {"ready": False, "reason": reason}
            return await self._answer(run, answer, waitFor="environment")

        await self._act(run_id, record)

    async def cancel(self, user_id: str, run_id: str, reason: str | None) -> None:
        """Works at once, also while the run is being driven."""
        async with self.engine.begin() as connection:
            if await end_run(connection, run_id, End("cancelled", reason, user_id)) is None:
                run = await find_run(connection, run_id)
                raise _ended(run) if run else _no_run()
        driving = self._driving.get(run_id)
        if driving:
            driving.cancel()

        async def clean_up() -> None:
            async with self.locks.hold(run_id):  # Another process may still drive it. It stops at its next step.
                await self.saver.adelete_thread(run_id)

        self._spawn(clean_up(), f"Cleaning up run {run_id}")

    # Upkeep, for the sweeper

    async def expire(self, run_id: str) -> None:
        await self._end(run_id, End("expired", EXPIRED), only_from=UNCLAIMED)

    async def recover(self, run_id: str) -> None:
        """Puts a run right that nobody drives: it waits, it is over, or its process died in the middle of a step."""
        async with self.locks.try_hold(run_id) as free:
            if not free:
                return
            async with self.engine.connect() as connection:
                run = await find_run(connection, run_id)
            if run is None or run["status"] not in ACTIVE:
                return
            try:
                graph = self._graph(run)
            except ValueError:
                logger.exception("The workflow of run %s cannot be compiled any more", run_id)
                await self._end(run_id, End("failed", CRASHED))
                return
            await self._settle(run_id, graph)

    async def forget(self, run_id: str) -> None:
        """Deletes the checkpoints of a run that has ended, unless its driver is about to."""
        async with self.locks.try_hold(run_id) as free:
            if free:
                await self.saver.adelete_thread(run_id)

    async def close(self, grace_seconds: float) -> None:
        """Lets the runs that are being driven get to their next wait, for a moment. The others count as died."""
        if self._tasks:
            await asyncio.wait(self._tasks, timeout=grace_seconds)
        left = list(self._tasks)
        for task in left:
            task.cancel()
        await asyncio.gather(*left, return_exceptions=True)

    async def idle(self) -> None:
        """Waits until this process drives nothing."""
        while self._tasks:
            await asyncio.wait(self._tasks)

    # Driving

    async def _act(self, run_id: str, record: Callable[[], Awaitable[Drive | None]]) -> None:
        """Takes the lock, records a change, and drives the run in the background. Returns once it is recorded."""
        recorded: asyncio.Future[None] = asyncio.get_running_loop().create_future()

        async def work() -> None:
            try:
                async with self.locks.hold(run_id):
                    task = asyncio.current_task()
                    assert task is not None
                    self._driving[run_id] = task
                    try:
                        drive = await record()
                        if not recorded.done():
                            recorded.set_result(None)
                        if drive:
                            await self._drive(run_id, drive)
                    finally:
                        del self._driving[run_id]
            except asyncio.CancelledError:
                if not recorded.done():
                    recorded.set_exception(unavailable("run_stopped", "The run was stopped. Load it again."))
                raise
            except Exception as error:
                if recorded.done():
                    raise
                recorded.set_exception(error)

        self._spawn(work(), f"Driving run {run_id}")
        # The work goes on when the caller hangs up.
        await asyncio.shield(recorded)

    def _spawn(self, work: Coroutine[Any, Any, None], what: str) -> None:
        def done(task: asyncio.Task[None]) -> None:
            self._tasks.discard(task)
            if not task.cancelled() and (error := task.exception()):
                logger.error("%s failed", what, exc_info=error)

        task = asyncio.create_task(work)
        self._tasks.add(task)
        task.add_done_callback(done)

    async def _drive(self, run_id: str, drive: Drive) -> None:
        """Runs the graph until everything in it waits or it is over. Needs the lock."""
        try:
            steps = drive.graph.astream(drive.given, _config(run_id), stream_mode="values", durability="sync")
            async for state in steps:
                async with self.engine.begin() as connection:
                    changes = await save_progress(connection, run_id, state)  # type: ignore[arg-type]
                if changes is None:  # Cancelled, by another process. Within this one, the task is cancelled.
                    await self.saver.adelete_thread(run_id)
                    return
                self.notifier.send(changes)
        except Exception:
            logger.exception("Run %s failed while it was driven", run_id)
            await self._end(run_id, End("failed", CRASHED))
            return
        await self._settle(run_id, drive.graph)

    async def _settle(self, run_id: str, graph: CompiledWorkflow) -> None:
        """Makes the status of a run follow from its checkpoints. Needs the lock. Doing it again changes nothing."""
        found = look(await graph.aget_state(_config(run_id)))
        match found.kind:
            case "waiting":
                assert found.state is not None
                waiting: tuple[Literal["running", "awaiting_approval"], dict[str, Any] | None] = (
                    ("awaiting_approval", found.question) if found.question else ("running", None)
                )
                async with self.engine.begin() as connection:
                    changes = await save_progress(connection, run_id, found.state, waiting=waiting)
                self.notifier.send(changes or [])
            case "completed":
                await self._end(run_id, End("completed"), found.state)
            case "failed":
                assert found.state is not None
                await self._end(run_id, End("failed", found.state["failure"]), found.state)
            case "died" | "missing":
                logger.warning("Run %s was cut off in the middle of a step", run_id)
                unfinished = [step["stepId"] for step in found.state["steps"]] if found.state else []
                broken = frozenset(unfinished) - found.waiting_steps
                await self._end(run_id, End("failed", DIED, broken_steps=broken), found.state)

    async def _end(
        self, run_id: str, end: End, state: RunState | None = None, *, only_from: frozenset[str] | None = None
    ) -> None:
        """The status goes first. If the process dies in between, the sweeper deletes what is left."""
        async with self.engine.begin() as connection:
            changes = await end_run(connection, run_id, end, state, only_from=only_from)
        if changes is not None:
            self.notifier.send(changes)
            await self.saver.adelete_thread(run_id)

    async def _run(self, run_id: str) -> RowMapping:
        async with self.engine.connect() as connection:
            run = await find_run(connection, run_id)
        if run is None:
            raise _no_run()
        return run

    def _graph(self, run: RowMapping, taken_over: int = 0) -> CompiledWorkflow:
        return compile_workflow(
            parse_spec(run["spec_snapshot"]),
            self.hooks(run["id"]),
            self.saver,
            default_harness=run["harness"] or DEFAULT_HARNESS,
            taken_over=taken_over,
            unattended=run["purpose"] == "benchmark",
            waits_for_environment=run["environment_check"],
        )

    async def _answer(self, run: RowMapping, answer: dict[str, Any], **wanted: str) -> Drive:
        """Continues the run at the wait that has these values."""
        graph = self._graph(run)
        snapshot = await graph.aget_state(_config(run["id"]))
        for item in snapshot.interrupts:
            if all(item.value.get(name) == value for name, value in wanted.items()):
                return Drive(graph, Command(resume={item.id: answer}))
        raise _not_waiting()


def _config(run_id: str) -> RunnableConfig:
    return {"configurable": {"thread_id": run_id}}


def _check_workflow(spec: Any, enabled_agents: dict[str, list[str]]) -> None:
    try:
        problems = [
            {"code": problem.code, "message": problem.message, "nodeId": problem.node_id}
            for problem in validate_workflow(parse_spec(spec), enabled_agents, enabled_agents)
        ]
    except ValidationError as error:
        problems = [
            {"code": "bad_spec", "message": f"{'.'.join(map(str, item['loc']))}: {item['msg']}", "nodeId": None}
            for item in error.errors()
        ]
    if problems:
        raise conflict("invalid_workflow", "This workflow cannot run yet. Fix its problems first.", problems)


def _no_run() -> HttpError:
    return not_found("There is no such run.")


def _ended(run: RowMapping) -> HttpError:
    return conflict("run_ended", f"This run is already {run['status']}.")


def _not_waiting() -> HttpError:
    return conflict("not_waiting", "The run does not wait for this step. Load it again to see what it waits for.")
