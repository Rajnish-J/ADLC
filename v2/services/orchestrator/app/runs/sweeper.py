"""Upkeep: expires requests that nobody picked up, and puts runs right whose process died.

The first pass is the recovery after a restart. The passes after it find what another process left behind.
"""

import asyncio
import logging
from collections.abc import Awaitable, Callable

from app.runs.runner import Runner
from app.runs.store import active_runs, leftover_threads, stale_requests

logger = logging.getLogger(__name__)

INTERVAL_SECONDS = 30.0
SWEEP_LOCK = "orchestrator.sweep"


async def sweep(runner: Runner) -> None:
    """One pass. Does nothing while another process makes one."""
    async with runner.locks.try_hold(SWEEP_LOCK) as free:
        if not free:
            return
        async with runner.engine.connect() as connection:
            stale = await stale_requests(connection)
            active = await active_runs(connection)
        await _each(stale, runner.expire)
        await _each(active, runner.recover)
        # Only now, because recovering a run can end it.
        async with runner.engine.connect() as connection:
            leftover = await leftover_threads(connection)
        await _each(leftover, runner.forget)


async def _each(run_ids: list[str], action: Callable[[str], Awaitable[None]]) -> None:
    """One run that cannot be handled must not stop the others."""
    for run_id in run_ids:
        try:
            await action(run_id)
        except Exception:
            logger.exception("The sweeper could not handle run %s", run_id)


async def sweep_forever(runner: Runner, interval: float = INTERVAL_SECONDS) -> None:
    while True:
        try:
            await sweep(runner)
        except Exception:
            logger.exception("A sweep failed")
        await asyncio.sleep(interval)
