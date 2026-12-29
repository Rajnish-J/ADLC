"""What the context package of a step is for."""

from typing import Any, Literal

import pytest

from app.harness.assignments import _context
from app.workflows.compiler import StepRequest


def request(phase: Literal["plan", "execute"] = "execute", agent: str = "implementer", **values: Any) -> StepRequest:
    return StepRequest("work-1", "work", phase, agent, (), "claude-code", "Do it", None, **values)


@pytest.mark.parametrize(
    ("step", "purpose"),
    [
        (request("plan"), "plan"),
        (request(), "implement"),
        (request(stage="implement"), "implement"),
        (request(stage="design"), "plan"),
        (request("plan", stage="review"), "review"),
        (request(agent="planner"), "plan"),
        (request(agent="reviewer"), "review"),
        (request(agent="reviewer", stage="implement"), "implement"),  # The workflow knows better than the name.
    ],
)
def test_the_stage_and_the_phase_say_what_it_is_for(step: StepRequest, purpose: str) -> None:
    assert _context(step) == {"context": {"purpose": purpose, "budget": None}}


def test_a_step_can_have_its_own_size_or_none() -> None:
    assert _context(request(context=4000)) == {"context": {"purpose": "implement", "budget": 4000}}
    assert _context(request(context="off")) == {}
