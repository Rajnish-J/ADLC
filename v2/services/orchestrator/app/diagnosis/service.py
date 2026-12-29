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
    add_session,
    database_time,
    find_session,
    load_material,
    open_sessions,
    save_report,
    set_status,
)
from app.errors import conflict, not_found
from app.runs.checkpoints import Locks

logger = logging.getLogger(__name__)

AT_ONCE = 4
"""Each one holds a connection for its lock, which the runs need too."""
GIVE_UP_AFTER = timedelta(minutes=15)
"""A session that is still open then failed again and again."""


class Diagnoser:
    def __init__(self, engine: AsyncEngine, locks: Locks, ai: AiClient | None) -> None:
        self.engine = engine
        self._locks = locks
        self._ai = ai
        self._room = asyncio.Semaphore(AT_ONCE)
        self._tasks: dict[str, asyncio.Task[None]] = {}

    async def request(self, session: NewSession) -> str:
        """Opens a session and starts on it. Gives its id at once."""
        async with self.engine.begin() as connection:
            session_id = await add_session(connection, session)
        self.start(session_id)
        return session_id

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
            await save_report(connection, session_id, report)
