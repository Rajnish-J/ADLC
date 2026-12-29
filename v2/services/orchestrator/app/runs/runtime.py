"""Everything that runs need while the service is up: connections, the runner, the sweeper and the reports."""

import asyncio
import logging
from collections.abc import Callable
from contextlib import AsyncExitStack

from app.ai.client import create_ai_client
from app.config import Config
from app.db.engine import get_engine
from app.diagnosis.service import Diagnoser
from app.errors import unavailable
from app.gates.policy import load_policy
from app.harness.assignments import HarnessHooks
from app.runs.checkpoints import Locks, create_saver, saver_pool
from app.runs.notify import Notifier
from app.runs.runner import Runner
from app.runs.sweeper import INTERVAL_SECONDS, sweep_forever
from app.workflows.compiler import RunHooks

logger = logging.getLogger(__name__)

GRACE_SECONDS = 5.0
"""How long runs may go on when the service stops."""
RETRY_SECONDS = 5.0


class Runtime:
    """Starts in the background and keeps trying, so the service is up before its database is."""

    def __init__(
        self,
        config: Config,
        hooks: Callable[[str], RunHooks] | None = None,
        sweep_interval: float = INTERVAL_SECONDS,
    ) -> None:
        self._config = config
        self._hooks = hooks
        self._policy = load_policy(config.gate_policy_file)
        self._ai = create_ai_client(config.ai)
        self._sweep_interval = sweep_interval
        self._runner: Runner | None = None
        self._diagnoser: Diagnoser | None = None
        self._main: asyncio.Task[None] | None = None
        self._stopping = asyncio.Event()
        self.ready = asyncio.Event()

    @property
    def runner(self) -> Runner:
        if self._runner is None:
            raise unavailable("starting", "The run service is starting. Try again in a moment.")
        return self._runner

    @property
    def diagnoser(self) -> Diagnoser:
        if self._diagnoser is None:
            raise unavailable("starting", "The run service is starting. Try again in a moment.")
        return self._diagnoser

    def start(self) -> None:
        self._main = asyncio.create_task(self._keep_running())

    async def stop(self) -> None:
        self._stopping.set()
        if self._main is None:
            return
        if self._runner is None:  # Still trying to connect.
            self._main.cancel()
        await asyncio.gather(self._main, return_exceptions=True)

    async def _keep_running(self) -> None:
        while not self._stopping.is_set():
            try:
                await self._run()
            except Exception as error:
                # The message of a connection error can hold the address of the database, but never its password.
                logger.error("Runs are not available yet: %s", error)
                await asyncio.sleep(RETRY_SECONDS)

    async def _run(self) -> None:
        async with AsyncExitStack() as stack:
            pool = saver_pool(self._config.database_url)
            stack.push_async_callback(pool.close)
            # This connects first, so a database that is not there is noticed before the pools start to retry.
            saver = await create_saver(self._config.database_url, pool)
            locks = Locks(self._config.database_url)
            stack.push_async_callback(locks.pool.close)
            await locks.pool.open(wait=True)
            notifier = Notifier(self._config.api_url, self._config.orchestrator_token)
            engine = get_engine()
            hooks = self._hooks or (lambda run_id: HarnessHooks(engine, run_id, self._policy, self._ai))
            runner = Runner(engine, saver, locks, notifier, hooks)
            diagnoser = Diagnoser(engine, locks, self._ai, notifier)
            background = [
                asyncio.create_task(notifier.deliver()),
                asyncio.create_task(sweep_forever(runner, self._sweep_interval, diagnoser)),
            ]
            self._runner = runner
            self._diagnoser = diagnoser
            self.ready.set()
            try:
                await self._stopping.wait()
            finally:
                self._runner = None
                self._diagnoser = None
                self.ready.clear()
                background[1].cancel()
                await asyncio.gather(runner.close(GRACE_SECONDS), diagnoser.close())
                background[0].cancel()
                await asyncio.gather(*background, return_exceptions=True)
