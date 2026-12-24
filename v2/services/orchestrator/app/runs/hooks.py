"""What a run needs from the outside world, until the parts that do it exist.

The harness protocol (#30) and the gate evaluator (#32) replace these.
"""

import logging

from app.workflows.compiler import GateRequest, StepRequest, Verdict

logger = logging.getLogger(__name__)


class PendingHooks:
    def __init__(self, run_id: str) -> None:
        self.run_id = run_id

    async def request_step(self, request: StepRequest) -> None:
        """Nothing takes the step yet, so the run waits until someone cancels it."""
        logger.warning(
            "Run %s waits at step %s: steps are not handed to %s yet", self.run_id, request.step_id, request.harness
        )

    async def evaluate_gate(self, request: GateRequest) -> Verdict:
        """Fails the run: work that nobody checked must not pass a gate."""
        raise NotImplementedError("There is no gate evaluator yet.")
