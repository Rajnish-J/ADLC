"""An orchestrator that gets into the middle of a step and stays there, until the test kills it.

python tests/dying_run.py DATABASE_URL RUN_ID
"""

import asyncio
import sys
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parents[1])]

from live_runs import WINDOW, Hooks, process  # noqa: E402


async def main(database: str, run_id: str) -> None:
    hooks = Hooks()
    async with process(database, hooks) as runner:
        await runner.claim(run_id, WINDOW)
        await hooks.at_gate.wait()
        print("in the gate", flush=True)
        await asyncio.sleep(60)


if __name__ == "__main__":
    # psycopg cannot work with the default event loop of Windows.
    asyncio.run(main(*sys.argv[1:]), loop_factory=asyncio.SelectorEventLoop)
