"""Upkeep: expires requests that nobody picked up, puts runs right whose process died, resends results that a run did
not get, fails steps whose VS Code window went away, starts diagnoses again that were cut off, and deletes captured
content past its end date.

The first pass is the recovery after a restart. The passes after it find what another process left behind.
"""

import asyncio
import logging
from collections.abc import Awaitable, Callable

from app.diagnosis.service import Diagnoser
from app.diagnosis.store import expire_debug_content
from app.environments.check import resend_checks
from app.harness.assignments import fail_offline_steps, resend_results
from app.harness.windows import forget_windows
from app.runs.evidence import expire_artifacts, expire_patches
from app.runs.runner import Runner
from app.runs.store import active_runs, leftover_threads, stale_requests

logger = logging.getLogger(__name__)

INTERVAL_SECONDS = 30.0
SWEEP_LOCK = "orchestrator.sweep"


async def sweep(runner: Runner, diagnoser: Diagnoser | None = None) -> None:
    """One pass. Does nothing while another process makes one."""
    async with runner.locks.try_hold(SWEEP_LOCK) as free:
        if not free:
            return
        async with runner.engine.connect() as connection:
            stale = await stale_requests(connection)
            active = await active_runs(connection)
        await _each(stale, runner.expire)
        await _each(active, runner.recover)
        await resend_results(runner)
        await resend_checks(runner)
        await fail_offline_steps(runner)
        async with runner.engine.begin() as connection:
            await forget_windows(connection)
        async with runner.engine.begin() as connection:
            await expire_artifacts(connection)
        async with runner.engine.begin() as connection:
            await expire_patches(connection)
        async with runner.engine.begin() as connection:
            await expire_debug_content(connection)
        if diagnoser:
            await diagnoser.recover()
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


async def sweep_forever(runner: Runner, interval: float = INTERVAL_SECONDS, diagnoser: Diagnoser | None = None) -> None:
    while True:
        try:
            await sweep(runner, diagnoser)
        except Exception:
            logger.exception("A sweep failed")
        await asyncio.sleep(interval)
