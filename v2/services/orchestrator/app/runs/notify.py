"""Tells the gateway that a run changed, so that it can tell the open web pages and editors.

This is only a hint to look again: the change itself is in the database. So a report that cannot be delivered is
logged and dropped, and never holds up or fails a run.
"""

import asyncio
import logging
from dataclasses import dataclass

import httpx2

from app.security import TOKEN_HEADER

logger = logging.getLogger(__name__)

TIMEOUT_SECONDS = 5.0
MAX_WAITING = 1_000


@dataclass(frozen=True)
class Change:
    """What RunChangedInputSchema in packages/contracts/src/runs.ts holds. With a step id, that step changed. With
    the id of a debug session, that session did."""

    run_id: str
    action: str
    step_id: str | None = None
    debug_session_id: str | None = None


class Notifier:
    """Sends the changes one after the other, in the order in which they were made."""

    def __init__(self, api_url: str, token: str) -> None:
        self._url = api_url.rstrip("/")
        self._headers = {TOKEN_HEADER: token}
        self._waiting: asyncio.Queue[Change] = asyncio.Queue(MAX_WAITING)

    def send(self, changes: list[Change]) -> None:
        """Call it after the change is committed. Does not wait."""
        for change in changes:
            try:
                self._waiting.put_nowait(change)
            except asyncio.QueueFull:
                logger.warning("Dropped a report about run %s: too many are waiting", change.run_id)

    async def deliver(self) -> None:
        """Runs for as long as the service does."""
        async with httpx2.AsyncClient(timeout=TIMEOUT_SECONDS, headers=self._headers) as client:
            while True:
                change = await self._waiting.get()
                body = {"action": change.action}
                if change.step_id:
                    body["stepId"] = change.step_id
                if change.debug_session_id:
                    body["debugSessionId"] = change.debug_session_id
                try:
                    response = await client.post(f"{self._url}/internal/runs/{change.run_id}/changed", json=body)
                    if response.status_code != 204:
                        logger.warning(
                            "The gateway answered %s to a report about run %s", response.status_code, change.run_id
                        )
                except httpx2.HTTPError as error:
                    logger.warning("Could not tell the gateway about run %s: %s", change.run_id, type(error).__name__)
                finally:
                    self._waiting.task_done()

    async def flush(self) -> None:
        """Waits until everything is delivered or dropped."""
        await self._waiting.join()
