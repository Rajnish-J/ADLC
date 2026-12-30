"""Makes diagnoses in the background, each once at a time, in whichever process has room.

An open session is all that says that a diagnosis is needed. Whoever makes it holds a lock with its name, so an open
session with a free lock belongs to a process that died, and the sweeper starts it again.
"""

import asyncio
import logging
from datetime import timedelta

from sqlalchemy.ext.asyncio import AsyncEngine

from app.ai.client import AiClient
from app.diagnosis.graph import diagnose
from app.diagnosis.model import Material, Report
from app.diagnosis.store import (
    OPEN,
    NewSession,
    TestReport,
    add_session,
    add_test_run,
    close_session,
    database_time,
    find_session,
    has_test_run,
    load_material,
    open_sessions,
    rate_diagnosis,
    save_report,
    session_of_test_run,
    set_status,
)
from app.errors import HttpError, conflict, not_found
from app.runs.checkpoints import Locks
from app.runs.evidence import lock_for_ci, lock_for_evidence
from app.runs.notify import Change, Notifier
from app.runs.store import find_run

logger = logging.getLogger(__name__)

AT_ONCE = 4
"""Each one holds a connection for its lock, which the runs need too."""
GIVE_UP_AFTER = timedelta(minutes=15)
"""A session that is still open then failed again and again."""


class Diagnoser:
    def __init__(
        self, engine: AsyncEngine, locks: Locks, ai: AiClient | None, notifier: Notifier | None = None
    ) -> None:
        self.engine = engine
        self._locks = locks
        self._ai = ai
        self._notifier = notifier
        self._room = asyncio.Semaphore(AT_ONCE)
        self._tasks: dict[str, asyncio.Task[None]] = {}

    async def request(self, session: NewSession) -> str:
        """Opens a session and starts on it. Gives its id at once."""
        async with self.engine.begin() as connection:
            run = await find_run(connection, session.run_id, lock=True)
            if run is None:
                raise not_found("There is no such run.")
            if session.test_run_id and not await has_test_run(connection, session.run_id, session.test_run_id):
                raise not_found("There is no such test run.")
            session_id = await add_session(connection, session)
        self.start(session_id)
        return session_id

    async def report(self, user_id: str, client_id: str | None, keep_days: int, report: TestReport) -> str | None:
        """Keeps a test run. When it did not pass, a session about it starts, and this gives its id.

        Without a client id it comes from CI, and the gateway has checked who asks for it.
        """
        async with self.engine.begin() as connection:
            now = await (
                lock_for_ci(connection, report.run_id)
                if client_id is None
                else lock_for_evidence(connection, user_id, report.run_id, client_id)
            )
            if not await add_test_run(connection, report, now + timedelta(days=keep_days)):
                return await session_of_test_run(connection, report.id)
            if report.passed:
                return None
            step_id = report.values.get("step_id")
            session = NewSession(report.run_id, "tests_failed", step_id, report.id, user_id)
            session_id = await add_session(connection, session)
        self._tell(report.run_id, session_id, "opened")
        self.start(session_id)
        return session_id

    async def close_one(self, session_id: str, user_id: str, status: str, resolution: str | None) -> None:
        async with self.engine.begin() as connection:
            if await find_session(connection, session_id, lock=True) is None:
                raise not_found("There is no such debug session.")
            if not await close_session(connection, session_id, user_id, status, resolution):
                raise conflict("session_closed", "This debug session is closed.")

    async def rate(
        self, session_id: str, diagnosis_id: str, user_id: str, verdict: str | None, right_cause: int | None
    ) -> None:
        async with self.engine.begin() as connection:
            if await find_session(connection, session_id, lock=True) is None:
                raise not_found("There is no such debug session.")
            result = await rate_diagnosis(connection, session_id, diagnosis_id, user_id, verdict, right_cause)
        if result == "no_diagnosis":
            raise not_found("There is no such diagnosis.")
        if result == "no_cause":
            raise HttpError(400, "invalid_request", "This diagnosis has no such cause.")

    async def again(self, session_id: str) -> None:
        """Another version, for example when there is more evidence now."""
        async with self.engine.begin() as connection:
            session = await find_session(connection, session_id, lock=True)
            if session is None:
                raise not_found("There is no such debug session.")
            if session["status"] in OPEN:
                raise conflict("already_running", "This failure is being diagnosed already.")
            if not await set_status(connection, session_id, "collecting", only_from=("diagnosed",)):
                raise conflict("session_closed", "This debug session is closed.")
        self.start(session_id)

    def start(self, session_id: str) -> None:
        """Works on an open session in the background."""
        if session_id in self._tasks:
            return
        task = asyncio.create_task(self._work(session_id))
        self._tasks[session_id] = task
        task.add_done_callback(lambda _: self._tasks.pop(session_id, None))

    async def recover(self) -> None:
        """Starts what another process left behind. The sweeper calls it."""
        async with self.engine.connect() as connection:
            waiting = await open_sessions(connection)
        for session_id in waiting:
            self.start(session_id)

    async def idle(self) -> None:
        while self._tasks:
            await asyncio.wait(list(self._tasks.values()))

    async def close(self) -> None:
        """What is not finished stays open, and starts again with the service."""
        left = list(self._tasks.values())
        for task in left:
            task.cancel()
        await asyncio.gather(*left, return_exceptions=True)

    async def _work(self, session_id: str) -> None:
        try:
            async with self._room, self._locks.try_hold(f"diagnosis.{session_id}") as free:
                if free:
                    await self._diagnose(session_id)
        except Exception:
            # It stays open, so the sweeper tries again.
            logger.exception("Could not diagnose session %s", session_id)

    async def _diagnose(self, session_id: str) -> None:
        async with self.engine.begin() as connection:
            session = await find_session(connection, session_id, lock=True)
            if session is None or session["status"] not in OPEN:
                return
            is_late = session["updated_at"] < await database_time(connection) - GIVE_UP_AFTER
            if session["status"] == "collecting":
                # From now on, `updated_at` says when this began. Trying again does not change it.
                await set_status(connection, session_id, "diagnosing")
        if is_late and session["status"] == "diagnosing":
            logger.error("Gave up on the diagnosis of session %s", session_id)
            report = Report(timeline=[], causes=[], no_ai_reason="failed")
        else:

            async def collect() -> Material:
                async with self.engine.connect() as connection:
                    return await load_material(connection, session)

            report = await diagnose(collect, self._ai)
        async with self.engine.begin() as connection:
            is_saved = await save_report(connection, session_id, report)
        if is_saved:
            self._tell(session["run_id"], session_id, "diagnosed")

    def _tell(self, run_id: str, session_id: str, action: str) -> None:
        if self._notifier:
            self._notifier.send([Change(run_id, action, debug_session_id=session_id)])
