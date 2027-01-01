"""What a run remembers between its steps. LangGraph saves it after every step, so it holds only plain JSON values.

Parallel branches all start from the same state, and what they return is merged. So a node returns only what it changed.
"""

import operator
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any, NotRequired, TypedDict

from langgraph.channels import Topic

from app.workflows.spec import RunBudget

LAST_OUTPUT = "System.LastMessage.Text"
"""The variable that holds the output of the latest agent step. A run starts with its task in it."""

FINDINGS = "System.GateFindings"
"""What a gate found about the tests when it did not pass: `reason` and `sessionId`. For the next agent step only."""

TASK = "System.Task"
"""The task of the run, which stays when the steps have output."""

FAILED = "System.FailedStep"
"""The agent step before, when it failed and the run went on: `label` and `error`. For the next agent step only."""

STEPS = "System.Steps"
"""Before the id of a step: how it ended the last time, with `status`, `output` and `error`."""

Step = dict[str, Any]
"""One step of a run, with the fields of RunStepSchema in packages/contracts/src/runs.ts, except for runId."""


def merge(old: dict[str, Any], new: dict[str, Any]) -> dict[str, Any]:
    return {**old, **new}


def merge_steps(old: list[Step], new: list[Step]) -> list[Step]:
    """Replaces a step that is there already, and gives a new one the next number."""
    steps = {step["stepId"]: step for step in old}
    for step in new:
        known = steps.get(step["stepId"])
        steps[step["stepId"]] = {**step, "seq": known["seq"] if known else len(steps) + 1}
    return list(steps.values())


def first(old: str | None, new: str | None) -> str | None:
    return old or new


class Retry(TypedDict):
    """What a run takes over from the one before it. Only the start of the run writes it."""

    from_step_id: str
    instruction: str | None
    """For the step it starts at."""
    steps: dict[str, Step]
    """The steps that are done already, by their id. The graph goes through them without doing them. Each has
    `takenFromRunId`, and a gate has the `findings` it gave."""


class RunState(TypedDict):
    variables: Annotated[dict[str, Any], merge]
    steps: Annotated[list[Step], merge_steps]
    failure: Annotated[str | None, first]
    """Why the run failed. Nothing new starts once it is set."""
    tokens: Annotated[int, operator.add]
    started_at: str
    asked_at: Annotated[dict[str, str], merge]
    """By node: since when a person has been asked."""
    pauses: Annotated[list[list[str]], operator.add]
    """When the run waited for a person: the start and the end of each wait."""
    joining: NotRequired[Annotated[Sequence[str], Topic(str)]]
    """The joins that were reached in the step before this one. LangGraph clears it after every step."""
    held: Annotated[dict[str, bool], merge]
    """By join: whether it has to wait for an earlier one."""
    policy: NotRequired[Annotated[dict[str, Any], merge]]
    """By node: the question that the rules of the project ask a person. None when they ask nothing."""
    retry: NotRequired[Retry | None]
    """Set for a run that tries again from a step of another one."""


def results(state: RunState) -> dict[str, dict[str, Any]]:
    """How each step ended the last time, by its node."""
    found: dict[str, dict[str, Any]] = {}
    for step in state["steps"]:
        if step["kind"] in ("agent", "gate", "approval") and step["status"] != "running":
            output = {"gate": step["gateReason"], "approval": (step["approval"] or {}).get("comment")}
            found[step["nodeId"]] = {
                "label": step["label"] or step["nodeId"],
                "status": step["status"],
                "output": output.get(step["kind"], step["output"]),
                "error": step["error"],
            }
    return found


def readable(state: RunState) -> dict[str, Any]:
    """The variables, with the results of the steps as `System.Steps.<id>`."""
    return {**{f"{STEPS}.{id}": result for id, result in results(state).items()}, **state["variables"]}


def iso(at: datetime) -> str:
    """The time as the contract writes it. These sort in the order of time."""
    return at.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def working_time(state: RunState, now: datetime) -> timedelta:
    """The time since the start without the waits for a person. Waits that overlap count once."""
    waited = timedelta()
    until = datetime.fromisoformat(state["started_at"])
    total = now - until
    for start, end in sorted(state["pauses"]):
        begin = max(datetime.fromisoformat(start), until)
        finish = datetime.fromisoformat(end)
        if finish > begin:
            waited += finish - begin
            until = finish
    return total - waited


def over_budget(budget: RunBudget, state: RunState, now: datetime, *, new_step: bool) -> str | None:
    """Why the run may not go on, if it may not. Branches that start together are checked together, so a run can go
    over its steps by the number of its parallel branches."""
    if new_step and sum(not is_taken_over(step) for step in state["steps"]) >= budget.max_steps:
        return f"The run stopped after {budget.max_steps} steps, the most it may take. Look for a loop without an exit."
    if working_time(state, now) > timedelta(milliseconds=budget.timeout_ms):
        return f"The run stopped because it worked for longer than {budget.timeout_ms / 1000:g} seconds."
    if budget.max_tokens is not None and state["tokens"] > budget.max_tokens:
        return f"The run stopped because it used more than {budget.max_tokens} tokens."
    return None


def is_taken_over(step: Step) -> bool:
    """Whether an earlier run did the step."""
    return step.get("takenFromRunId") is not None


def initial_state(
    task: str, now: datetime, variables: Mapping[str, Any] | None = None, retry: Retry | None = None
) -> RunState:
    """The input of a new run. `task` is what the first agent gets to work on."""
    state: RunState = {
        "variables": {**(variables or {}), LAST_OUTPUT: task, TASK: task},
        "steps": [],
        "failure": None,
        "tokens": 0,
        "started_at": iso(now),
        "asked_at": {},
        "pauses": [],
        "held": {},
        "policy": {},
    }
    if retry:
        state["retry"] = retry
    return state
