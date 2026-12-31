"""Runs in a real database, for the tests: a project to work in, and processes that can stop and start."""

import asyncio
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from typing import Any

from sqlalchemy import insert, select, text
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from app.db.engine import sqlalchemy_url
from app.db.tables import (
    agents,
    environment_checks,
    project_agents,
    projects,
    run_events,
    run_steps,
    runs,
    stories,
    story_activity,
    story_tasks,
    users,
    workflows,
)
from app.harness.windows import heartbeat
from app.runs.checkpoints import Locks, create_saver, saver_pool
from app.runs.notify import Change, Notifier
from app.runs.runner import Runner, RunRequest
from app.workflows.compiler import GateRequest, PolicyRequest, PolicyVerdict, RunHooks, StepRequest, Verdict
from app.workflows.spec import WorkflowSpec

WINDOW = "window-1234"
HARNESSES = ("claude-code", "copilot")
FEATURES = ("checks", "git")
CHECKS: dict[str, Any] = {
    "files": [],
    "fileCount": 0,
    "scans": [
        {"scan": scan, "problem": None, "findings": [], "count": 0}
        for scan in ("secrets", "dependencies", "risky_changes")
    ],
    "actions": [],
    "commandsSeen": True,
}
"""What the extension sends when nothing changed. A step without it is stopped."""


class Hooks:
    """A harness that takes every step, and a gate that passes once it is allowed to answer."""

    def __init__(self) -> None:
        self.requests: list[StepRequest] = []
        self.gates = 0
        self.at_gate = asyncio.Event()
        self.open_gate = asyncio.Event()

    def __call__(self, _run_id: str) -> RunHooks:
        return self

    async def request_step(self, request: StepRequest) -> None:
        self.requests.append(request)

    async def evaluate_gate(self, _request: GateRequest) -> Verdict:
        self.gates += 1
        self.at_gate.set()
        await self.open_gate.wait()
        return Verdict(True, "Good")

    async def check_policies(self, _request: PolicyRequest) -> PolicyVerdict:
        return PolicyVerdict()


class Reports(Notifier):
    """Keeps what the gateway would be told."""

    def __init__(self) -> None:
        super().__init__("http://127.0.0.1:1", "token")
        self.sent: list[Change] = []

    def send(self, changes: list[Change]) -> None:
        self.sent += changes

    @property
    def of_runs(self) -> list[str]:
        return [change.action for change in self.sent if change.step_id is None]


@asynccontextmanager
async def process(
    database: str, hooks: Callable[[str], RunHooks] | None = None, reports: Reports | None = None
) -> AsyncIterator[Runner]:
    """What one orchestrator has while it is up. No sweeper: the tests sweep when they want to."""
    engine = create_async_engine(sqlalchemy_url(database))
    pool = saver_pool(database)
    locks = Locks(database)
    try:
        saver = await create_saver(database, pool)
        await locks.pool.open(wait=True)
        runner = Runner(engine, saver, locks, reports or Reports(), hooks or Hooks())
        try:
            yield runner
        finally:
            await runner.close(0)
    finally:
        await locks.pool.close()
        await pool.close()
        await engine.dispose()


class Project:
    """A project with a story and the agent `planner`."""

    def __init__(self, engine: AsyncEngine) -> None:
        self.engine = engine
        self.id = self.user_id = self.story_id = self.agent_id = ""

    async def _add(self, table: Any, **values: Any) -> str:
        async with self.engine.begin() as connection:
            id: str = (await connection.execute(insert(table).values(values).returning(table.c.id))).scalar_one()
        return id

    async def create(self) -> "Project":
        async with self.engine.begin() as connection:
            org_id = (
                await connection.execute(text("INSERT INTO organizations (name, slug) VALUES ('O', 'o') RETURNING id"))
            ).scalar_one()
        self.user_id = await self._add(users, org_id=org_id, email="a@example.com", display_name="A")
        self.id = await self._add(projects, org_id=org_id, key="DEMO", name="Demo")
        self.story_id = await self.add_story(1)
        self.agent_id = await self._add(agents, slug="planner", source="builtin", name="Planner", stage="design")
        async with self.engine.begin() as connection:
            await connection.execute(insert(project_agents).values(project_id=self.id, agent_id=self.agent_id))
            await heartbeat(connection, self.user_id, WINDOW, HARNESSES, FEATURES)
        return self

    async def add_story(self, number: int, **values: Any) -> str:
        return await self._add(stories, project_id=self.id, number=number, title="Login", **values)

    async def add_task(self, story_id: str) -> str:
        return await self._add(story_tasks, story_id=story_id, number=1, title="Form", description="With two fields")

    async def add_check(self, run_id: str, *wrong: str) -> str:
        """What the gateway stores of a check. `wrong` are the kinds of what it found missing. Gives its id."""
        items = [{"kind": kind, "name": "X", "status": "missing", "detail": None, "fix": "Add it"} for kind in wrong]
        async with self.engine.begin() as connection:
            query = text(
                "INSERT INTO computers (user_id, key, name, platform) VALUES (:user, gen_random_uuid(), 'pc', 'linux')"
                " RETURNING id"
            )
            computer = (await connection.execute(query, {"user": self.user_id})).scalar_one()
        about = {"project_id": self.id, "computer_id": str(computer), "folder_name": "shop"}
        return await self._add(environment_checks, **about, run_id=run_id, passed=not wrong, items=items)

    async def add_workflow(self, spec: WorkflowSpec | dict[str, Any]) -> str:
        body = spec if isinstance(spec, dict) else spec.model_dump(mode="json", by_alias=True, exclude_none=False)
        for item in body.get("nodes", []):
            if item.get("position", "") is None:
                del item["position"]
        return await self._add(workflows, project_id=self.id, name="Delivery", spec=body)

    async def request(self, runner: Runner, spec: WorkflowSpec | dict[str, Any], **values: Any) -> str:
        wanted = {"story_id": self.story_id, **values}
        request = RunRequest(self.id, await self.add_workflow(spec), "claude-code", **wanted)
        return await runner.request(self.user_id, request)

    async def start(self, runner: Runner, spec: WorkflowSpec, *, wait: bool = True) -> str:
        """A run that was claimed. With `wait`, it got as far as it can without an answer."""
        run_id = await self.request(runner, spec)
        await runner.claim(run_id, WINDOW)
        if wait:
            await runner.idle()
        return run_id

    async def run(self, run_id: str) -> dict[str, Any]:
        async with self.engine.connect() as connection:
            return dict((await connection.execute(select(runs).where(runs.c.id == run_id))).mappings().one())

    async def steps(self, run_id: str) -> list[tuple[str, str]]:
        query = select(run_steps.c.step_id, run_steps.c.status).where(run_steps.c.run_id == run_id)
        async with self.engine.connect() as connection:
            return [(row[0], row[1]) for row in await connection.execute(query.order_by(run_steps.c.seq))]

    async def events(self, run_id: str) -> list[tuple[str, str]]:
        query = select(run_events).where(run_events.c.run_id == run_id).order_by(run_events.c.seq)
        async with self.engine.connect() as connection:
            rows = (await connection.execute(query)).mappings().all()
        assert [row["seq"] for row in rows] == list(range(len(rows)))
        return [(row["type"], row["step_id"]) for row in rows]

    async def activity(self) -> list[tuple[str, str | None, str | None]]:
        async with self.engine.connect() as connection:
            rows = (await connection.execute(select(story_activity).order_by(story_activity.c.id))).mappings()
            return [(row["kind"], row["actor_id"], row["data"].get("status")) for row in rows]

    async def execute(self, statement: str, **values: Any) -> None:
        async with self.engine.begin() as connection:
            await connection.execute(text(statement), values)

    async def checkpoints(self, run_id: str) -> int:
        """The rows that LangGraph has for the run, in all of its tables."""
        tables = ("checkpoints", "checkpoint_blobs", "checkpoint_writes")
        counts = " + ".join(f"(SELECT count(*) FROM orchestrator.{table} WHERE thread_id = :id)" for table in tables)
        async with self.engine.connect() as connection:
            count: int = (await connection.execute(text(f"SELECT {counts}"), {"id": run_id})).scalar_one()
        return count


@asynccontextmanager
async def project_in(database: str) -> AsyncIterator[Project]:
    engine = create_async_engine(sqlalchemy_url(database))
    try:
        yield await Project(engine).create()
    finally:
        await engine.dispose()
