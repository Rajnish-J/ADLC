"""Compiles a workflow into a LangGraph graph.

The trigger becomes the start and an end becomes the end. Conditions become conditional edges. Every other node becomes
one or more graph nodes, named after its id and what they do:

    agent         id/plan -> id/plan-wait -> id/approve -> id/execute -> id/execute-wait -> id/policy -> id/policy-wait
                  id/execute -> ... -> id/policy-wait, when nobody has to approve the plan
    approval      id/ask -> id/wait
    gate, set-variable and goto   id/run
    a step where parallel branches meet   id/join -> id/merge, before its own nodes
    the start     /environment -> /environment-wait, only for a run that waits until its environment is ready
    the end       /end -> /end-check -> /end-wait, once for all ends

The rules of the project (app/policies) are checked in `policy` and at the end. No step hands on what it did, and no run
ends, before they let it.

A run that tries again from a step goes through the same graph from its start. A step that an earlier run did gives what
it gave then, and nothing is asked of a harness or a gate. So conditions, loops and joins need no rules of their own.

A run waits by interrupting the graph. LangGraph then runs the waiting node again from its first line, and after a crash
it can run any node again. So the nodes that wait only wait and write down the answer. What reaches the outside world is
in the nodes before them and in the gate, through `RunHooks`, with a step id that stays the same.
"""

import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal, Protocol
from urllib.parse import quote

from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langgraph.types import interrupt

from app.workflows.conditions import Expression, is_true, parse_expression, parse_value
from app.workflows.graph import Graph
from app.workflows.prompts import render
from app.workflows.spec import (
    AgentNode,
    ApprovalNode,
    ConditionNode,
    EndNode,
    GateNode,
    GateTests,
    GotoNode,
    SdlcStep,
    SetVariableNode,
    StepContext,
    TriggerNode,
    WorkflowNode,
    WorkflowSpec,
)
from app.workflows.state import (
    FAILED,
    FINDINGS,
    LAST_OUTPUT,
    TASK,
    RunState,
    Step,
    is_taken_over,
    iso,
    over_budget,
    readable,
    results,
)
from app.workflows.validate import InvalidWorkflowError, graph_problems

logger = logging.getLogger(__name__)

Update = dict[str, Any]
Action = Callable[[RunState], Awaitable[Update]]
CompiledWorkflow = CompiledStateGraph[RunState, None, RunState, RunState]

DEFAULT_STAGE: SdlcStep = "implement"
RUN_END = "run-end"
"""The step id of what is asked about the whole run, as RUN_END_STEP_ID in packages/contracts/src/runs.ts."""
END_CHECK = "/end"
"""No step can have this name: that of a step begins with its id."""
ENVIRONMENT = "/environment"
"""The wait for the environment. It is no step of the run, and has a name like the end for the same reason."""
BY_PLATFORM = {
    "approved": True,
    "comment": "Approved by the platform, because this run is a try of a benchmark.",
    "decidedBy": None,
}
NOBODY = "Nobody can approve it, because this run is a try of a benchmark."


@dataclass(frozen=True)
class StepRequest:
    """Work for a harness."""

    step_id: str
    node_id: str
    phase: Literal["plan", "execute"]
    agent_slug: str
    skills: tuple[str, ...]
    harness: str
    task: str
    """The prompt of the step. Without one, the output of the agent step before this one, or the task of the run."""
    approved_plan: str | None
    findings: dict[str, Any] | None = None
    """What the gate before this step found about the tests, as in FINDINGS. The step is there to fix it."""
    stage: SdlcStep | None = None
    context: StepContext = "auto"
    tools: tuple[str, ...] | None = None
    """The only tools of the agent that it may use. None means all of them."""
    model: str | None = None
    max_turns: int | None = None
    goes_on: bool = False
    """The run goes on when the harness could not do the step. So the rules check what it changed all the same."""


@dataclass(frozen=True)
class GateRequest:
    step_id: str
    node_id: str
    stage: SdlcStep
    output: str
    """What is judged: the output of the latest agent step."""
    tests: GateTests | None = None
    """The setting of the gate."""


@dataclass(frozen=True)
class Verdict:
    passed: bool
    reason: str
    tokens_in: int = 0
    """What judging took. It counts for the run like the tokens of a harness."""
    tokens_out: int = 0
    findings: dict[str, Any] | None = None
    """For the next agent step, when the tests did not pass. No text of the tests is in it: that is evidence, which is
    deleted one day, and the state of a run is not."""


@dataclass(frozen=True)
class PolicyRequest:
    """A check of the rules."""

    step_id: str | None
    """None at the end of the run."""
    label: str
    steps: tuple[Step, ...]
    """All steps of the run up to now."""


@dataclass(frozen=True)
class PolicyVerdict:
    """What the rules say. Without `blocked` and `question`, the run goes on."""

    blocked: str | None = None
    """Why the run ends here."""
    question: str | None = None
    """For a person, who has to say yes before the run goes on."""
    context: str | None = None
    """The rules and the files."""
    answered_by: Literal["lead", "starter"] = "lead"


class RunHooks(Protocol):
    """What a run needs from the outside world.

    Either can be called again with the same step id (and phase) after a crash. The second call must not do the work
    twice.
    """

    async def request_step(self, request: StepRequest) -> None:
        """Hands a step to a harness. The run then waits, and is resumed with the result:

        - of a plan: `plan`;
        - of an execution: `output`, `model`, `skillsUsed`, `changedFiles`, `toolCalls` and `checks`;
        - of both: `tokensIn` and `tokensOut`, or `error` when the harness could not do it.
        """

    async def evaluate_gate(self, request: GateRequest) -> Verdict: ...

    async def check_policies(self, request: PolicyRequest) -> PolicyVerdict:
        """Whether the rules let the run go on. When this fails, the run ends: a rule that cannot be checked holds."""


def _utc_now() -> datetime:
    return datetime.now(UTC)


def compile_workflow(
    spec: WorkflowSpec,
    hooks: RunHooks,
    checkpointer: BaseCheckpointSaver[Any],
    *,
    default_harness: str,
    clock: Callable[[], datetime] = _utc_now,
    taken_over: int = 0,
    unattended: bool = False,
    waits_for_environment: bool = False,
) -> CompiledWorkflow:
    """The graph of a run. Start it with `initial_state()`. `taken_over` is how many steps an earlier run did: they do
    not count for the budget, but the graph goes through them.

    An `unattended` run waits for no person. The platform approves its plans and the approvals of the workflow, and the
    run says so. What a rule would ask a person ends the run.

    A run that `waits_for_environment` stops before its first step. Resume it with `ready`, and with `reason` when it
    is not and nobody is there to do something about it.

    Compiling the same spec again gives the same graph, so a run can go on in another process. Interrupts hold
    `waitFor`: "harness" (with `stepId`, `nodeId`, `phase` and `harness`), "person" (with the fields of
    PendingApprovalSchema) or "environment". Resume the first with a result as described at `RunHooks`, and the second
    with an ApprovalDecisionSchema.

    Raises an InvalidWorkflowError when the workflow cannot run. Whether the project has the agents is not checked
    here: call `validate_workflow` before a run starts.
    """
    problems = graph_problems(spec)
    if problems:
        raise InvalidWorkflowError(problems)
    compiler = _Compiler(spec, hooks, default_harness, clock, unattended)
    return compiler.compile(checkpointer, taken_over, waits_for_environment)


def new_step(state: RunState, node: WorkflowNode, now: datetime) -> Step:
    """A node that runs again gets another step, with the next number."""
    runs = sum(step["nodeId"] == node.id for step in state["steps"])
    return {
        "stepId": f"{node.id}-{runs + 1}",
        "nodeId": node.id,
        "kind": node.kind,
        "label": node.label,
        "status": "running",
        "agentSlug": None,
        "skills": [],
        "skillsUsed": [],
        "harness": None,
        "model": None,
        "plan": None,
        "output": None,
        "error": None,
        "approval": None,
        "gatePass": None,
        "gateReason": None,
        "changedFiles": [],
        "toolCalls": None,
        "tokensIn": None,
        "tokensOut": None,
        "startedAt": iso(now),
        "finishedAt": None,
        "takenFromRunId": None,
    }


def _done_before(step: Step, state: RunState) -> Step | None:
    """The new step as an earlier run did it. None when this run has to do it."""
    retry = state.get("retry")
    done = retry["steps"].get(step["stepId"]) if retry else None
    # Another kind: the workflow was changed since then.
    if done is None or done["kind"] != step["kind"]:
        return None
    return {**step, **done, "startedAt": step["startedAt"], "finishedAt": step["startedAt"]}


def _task(state: RunState, step: Step, prompt: str | None) -> str:
    """What the step works on, with what the person wants to be different this time."""
    variables = state["variables"]
    task = str(variables.get(LAST_OUTPUT) or "")
    if prompt is not None:
        task = render(prompt, str(variables.get(TASK) or ""), results(state))
    if failed := variables.get(FAILED):
        task += f'\n\nThe step "{failed["label"]}" before this one failed, and the workflow goes on: {failed["error"]}'
    retry = state.get("retry")
    if not retry or not retry["instruction"] or step["stepId"] != retry["from_step_id"]:
        return task
    return f"{task}\n\nThis is another attempt. What to do differently:\n{retry['instruction']}".strip()


def _reached_end(state: RunState) -> bool:
    """Whether every branch is there. LangGraph starts all nodes that it held back at the same time, and the branch of
    a join still has to arrive."""
    return set(state["joining"]) <= {END_CHECK}


def _current_step(state: RunState, node: WorkflowNode) -> Step:
    return next(step for step in reversed(state["steps"]) if step["nodeId"] == node.id)


def _latest_agent_step(state: RunState) -> Step | None:
    """The one whose work is judged. One that failed is among them only when the run went on after it."""
    done = (
        step
        for step in reversed(state["steps"])
        if step["kind"] == "agent" and step["status"] in ("succeeded", "failed")
    )
    return next(done, None)


def _outcome(step: Step | None) -> str:
    """What an agent step did, for the gate or the person who judges it."""
    if step is None:
        return ""
    if step["status"] == "failed":
        return f'The step "{step["label"] or step["nodeId"]}" failed: {step["error"]}'
    return step["output"] or ""


def _tokens(step: Step, result: dict[str, Any]) -> tuple[Step, int]:
    """The token counts of the step with those of the result added, and how many were added.

    Most harnesses do not tell them. Then the count of the step is missing and not zero, also when only its plan or only
    its execution was counted. A harness that failed may not have had the time to tell, so what was known stays."""
    counts: dict[str, Any] = {}
    for name in ("tokensIn", "tokensOut"):
        known, more = step[name], result.get(name)
        plan_not_counted = step["plan"] is not None and known is None
        if more is None:
            counts[name] = known if result.get("error") else None
        else:
            counts[name] = None if plan_not_counted else (known or 0) + int(more)
    return counts, sum(int(result.get(name) or 0) for name in ("tokensIn", "tokensOut"))


class _Compiler:
    def __init__(
        self,
        spec: WorkflowSpec,
        hooks: RunHooks,
        default_harness: str,
        clock: Callable[[], datetime],
        unattended: bool = False,
    ) -> None:
        self.spec = spec
        self.unattended = unattended
        self.hooks = hooks
        self.default_harness = default_harness
        self.clock = clock
        self.graph = Graph(spec)
        self.trigger = next(node.id for node in spec.nodes if isinstance(node, TriggerNode))
        self.joins = self.graph.joins()
        self.earlier_joins = self.graph.earlier(self.joins, self.trigger)
        self.predicates: dict[str, Expression] = {
            node.id: parse_expression(node.data.predicate or "true")
            for node in spec.nodes
            if isinstance(node, ConditionNode)
        }
        self.builder: StateGraph[RunState, None, RunState, RunState] = StateGraph(RunState)

    def compile(
        self, checkpointer: BaseCheckpointSaver[Any], taken_over: int = 0, waits_for_environment: bool = False
    ) -> CompiledWorkflow:
        self._leave(self._environment() if waits_for_environment else START, self.trigger)
        for node in self.spec.nodes:
            match node:
                case AgentNode():
                    phases = self._agent(node)
                case ApprovalNode():
                    phases = self._approval(node)
                case GateNode():
                    phases = {"run": self._gate(node)}
                case SetVariableNode():
                    phases = {"run": self._set_variable(node)}
                case GotoNode():
                    phases = {"run": self._goto(node)}
                case _:
                    continue
            names = [self._name(node.id, phase) for phase in phases]
            for name, action in zip(names, phases.values(), strict=True):
                self._add(name, action)
            for name, following in zip(names, names[1:], strict=False):
                self._go(name, self._always(following), [following])
            if node.id in self.joins:
                self._join(node, names[0])
            self._leave(names[-1], node.id)
        self._end()
        # A step takes at most 7 graph steps, and a join before it 2, or 4 when it has to wait for an earlier one.
        limit = 12 * (self.spec.budget.max_steps + taken_over + 1)
        return self.builder.compile(checkpointer=checkpointer).with_config({"recursion_limit": limit})

    # Nodes and edges

    @staticmethod
    def _name(id: str, phase: str) -> str:
        # LangGraph reserves some characters and names. Encoded, two ids can never give the same name either.
        return f"{quote(id, safe=' ')}/{phase}"

    def _add(self, name: str, action: Action, *, defer: bool = False) -> None:
        async def run(state: RunState) -> Update:
            # A parallel branch may have failed the run in the graph step before this one.
            return {} if state["failure"] else await action(state)

        self.builder.add_node(name, run, defer=defer)

    def _go(self, name: str, route: Callable[[RunState], list[str]], possible: list[str]) -> None:
        def next_nodes(state: RunState) -> list[str]:
            return [END] if state["failure"] else route(state)

        self.builder.add_conditional_edges(name, next_nodes, list(dict.fromkeys([*possible, END])))

    @staticmethod
    def _always(name: str) -> Callable[[RunState], list[str]]:
        return lambda _state: [name]

    def _entry(self, id: str) -> str:
        node = self.graph.nodes[id]
        if isinstance(node, EndNode):
            return END_CHECK
        if id in self.joins:
            return self._name(id, "join")
        if isinstance(node, AgentNode):
            return self._name(id, "plan" if node.data.require_plan_approval else "execute")
        return self._name(id, "ask" if isinstance(node, ApprovalNode) else "run")

    def _leave(self, name: str, id: str) -> None:
        """The edges after the last graph node of a step, through any conditions."""
        possible = self._possible(id)
        unmatched = self._name(id, "unmatched")
        if self._can_be_stuck(id):
            possible.append(unmatched)

            async def stuck(_state: RunState) -> Update:
                label = self.graph.nodes[id].label or id
                return {"failure": f'No condition after "{label}" holds, and there is no other way on.'}

            self._add(unmatched, stuck)
            self._go(unmatched, self._always(END), [])

        def route(state: RunState) -> list[str]:
            return list(dict.fromkeys(self._chosen(id, readable(state)))) or [unmatched]

        self._go(name, route, possible)

    def _chosen(self, id: str, variables: dict[str, Any]) -> list[str]:
        entries = [self._entry(target) for target in self.graph.steps_after(id)]
        for condition in self.graph.conditions_after(id):
            if is_true(self.predicates[condition.id](variables)):
                return [*entries, *self._chosen(condition.id, variables)]
        return entries

    def _possible(self, id: str) -> list[str]:
        entries = [self._entry(target) for target in self.graph.steps_after(id)]
        for condition in self.graph.conditions_after(id):
            entries += self._possible(condition.id)
        return entries

    def _can_be_stuck(self, id: str) -> bool:
        """Whether there can be no way on after this node, because none of its conditions holds."""
        if self.graph.steps_after(id):
            return False
        conditions = self.graph.conditions_after(id)
        return all(condition.data.branch != "ELSE" for condition in conditions) or any(
            self._can_be_stuck(condition.id) for condition in conditions
        )

    def _join(self, node: WorkflowNode, entry: str) -> None:
        """Makes parallel branches that meet at a node run it once.

        LangGraph holds a deferred node back until nothing else runs. It then starts all of them at the same time. When
        an earlier join is one of them, its branch still has to arrive here, so this one goes back to waiting.
        """
        join, merge = self._name(node.id, "join"), self._name(node.id, "merge")

        async def reached(_state: RunState) -> Update:
            return {"joining": [node.id]}

        async def hold(state: RunState) -> Update:
            return {"held": {node.id: not self.earlier_joins[node.id].isdisjoint(state["joining"])}}

        self._add(join, reached, defer=True)
        self._add(merge, hold)
        self._go(join, self._always(merge), [merge])
        self._go(merge, lambda state: [join if state["held"][node.id] else entry], [join, entry])

    def _environment(self) -> str:
        """The wait before the first step. Gives the last of its nodes."""
        wait = f"{ENVIRONMENT}-wait"

        async def begin(_state: RunState) -> Update:
            return {"asked_at": {ENVIRONMENT: iso(self.clock())}}

        async def until_ready(state: RunState) -> Update:
            answer: dict[str, Any] = interrupt({"waitFor": "environment", "stepId": ENVIRONMENT})
            pause: Update = {"pauses": [[state["asked_at"][ENVIRONMENT], iso(self.clock())]]}
            return pause if answer.get("ready") is True else {**pause, "failure": str(answer["reason"])}

        self._add(ENVIRONMENT, begin)
        self._add(wait, until_ready)
        self._go(START, self._always(ENVIRONMENT), [ENVIRONMENT])
        self._go(ENVIRONMENT, self._always(wait), [wait])
        return wait

    def _end(self) -> None:
        """The last nodes of every run. No branch gets around them, because each end leads here."""
        check, wait = f"{END_CHECK}-check", f"{END_CHECK}-wait"

        async def reached(_state: RunState) -> Update:
            return {"joining": [END_CHECK]}

        async def look(state: RunState) -> Update:
            if not _reached_end(state):
                return {"held": {END_CHECK: True}}
            request = PolicyRequest(None, "The run", tuple(state["steps"]))
            verdict = await self._policies(request)
            if verdict.blocked:
                return {"held": {END_CHECK: False}, "failure": verdict.blocked}
            return {"held": {END_CHECK: False}, **self._asked(END_CHECK, verdict)}

        async def answer(state: RunState) -> Update:
            asked = (state.get("policy") or {}).get(END_CHECK)
            if not asked:
                return {}
            decision, pause = self._ask(state, END_CHECK, RUN_END, "policy", **asked)
            if decision["approved"]:
                return pause
            return {**pause, "failure": _refusal("What the rules found in this run was not approved", decision)}

        self._add(END_CHECK, reached, defer=True)
        self._add(check, look)
        self._add(wait, answer)
        self._go(END_CHECK, self._always(check), [check])
        self._go(check, lambda state: [END_CHECK if state["held"][END_CHECK] else wait], [END_CHECK, wait])
        self._go(wait, self._always(END), [])

    async def _policies(self, request: PolicyRequest) -> PolicyVerdict:
        try:
            verdict = await self.hooks.check_policies(request)
            if verdict.question is not None and self.unattended:
                return PolicyVerdict(blocked="\n".join(filter(None, [verdict.question, verdict.context, NOBODY])))
            return verdict
        except Exception:
            logger.exception("The rules could not be checked for %s", request.step_id or "the end of a run")
            about = f'"{request.label}"' if request.step_id else "this run"
            return PolicyVerdict(blocked=f"The rules for {about} could not be checked, so the run stopped.")

    def _asked(self, key: str, verdict: PolicyVerdict) -> Update:
        """Keeps the question for the node that waits, which only waits."""
        if verdict.question is None:
            return {"policy": {key: None}}
        asked = {"question": verdict.question, "context": verdict.context, "answeredBy": verdict.answered_by}
        return {"policy": {key: asked}, "asked_at": {key: iso(self.clock())}}

    # Kinds of steps

    def _start(self, state: RunState, node: WorkflowNode) -> tuple[Step, Update | None]:
        """A new step, or an update that fails the run when its budget is used up."""
        now = self.clock()
        problem = over_budget(self.spec.budget, state, now, new_step=True)
        return new_step(state, node, now), {"failure": problem} if problem else None

    def _finish(self, step: Step, status: str = "succeeded", **fields: Any) -> Step:
        return {**step, **fields, "status": status, "finishedAt": iso(self.clock())}

    def _fail(self, step: Step, message: str, status: str = "failed", **fields: Any) -> Update:
        return {"steps": [self._finish(step, status, error=message, **fields)], "failure": message}

    def _handles_no(self, node: GateNode | ApprovalNode) -> bool:
        """Whether the workflow says what happens after a no. Without that, a no ends the run."""
        return node.data.output_var is not None and bool(self.graph.conditions_after(node.id))

    def _agent(self, node: AgentNode) -> dict[str, Action]:
        data = node.data
        harness = data.harness or self.default_harness
        label = node.label or node.id
        goes_on = data.on_error == "continue"

        async def request(state: RunState, step: Step, phase: Literal["plan", "execute"]) -> Update:
            order = StepRequest(
                step_id=step["stepId"],
                node_id=node.id,
                phase=phase,
                agent_slug=data.agent_slug or "",
                skills=tuple(data.skills),
                harness=harness,
                task=_task(state, step, data.prompt),
                approved_plan=step["plan"],
                findings=state["variables"].get(FINDINGS),
                stage=data.sdlc_step,
                context=data.context,
                tools=None if data.tools is None else tuple(data.tools),
                model=data.model,
                max_turns=data.max_turns,
                goes_on=goes_on,
            )
            try:
                await self.hooks.request_step(order)
            except Exception:
                logger.exception("Step %s could not be handed to %s", order.step_id, harness)
                return self._fail(step, f'"{label}" could not be handed to {harness}.')
            return {"steps": [step]}

        async def begin(state: RunState, phase: Literal["plan", "execute"]) -> Update:
            step, refused = self._start(state, node)
            if done := _done_before(step, state):
                return {"steps": [done], "variables": after(state, done)}
            step |= {"agentSlug": data.agent_slug, "skills": list(data.skills), "harness": harness}
            return refused or await request(state, step, phase)

        def after(state: RunState, step: Step) -> dict[str, Any]:
            """The variables after the step. The next one works on what the last one that succeeded gave."""
            variables: dict[str, Any] = {}
            if step["error"]:
                variables[FAILED] = {"label": label, "error": step["error"]}
                # Not what it gave an earlier time.
                return {**variables, data.output_var: None} if data.output_var else variables
            output = str(step["output"] or "")
            variables = {LAST_OUTPUT: output, **({data.output_var: output} if data.output_var else {})}
            for name in (FINDINGS, FAILED):
                if state["variables"].get(name):
                    variables[name] = None
            return variables

        def unless_done(action: Action) -> Action:
            """The rest of a step that is over does nothing: an earlier run did it, or its plan failed."""

            async def run(state: RunState) -> Update:
                return {} if _current_step(state, node)["status"] != "running" else await action(state)

            return run

        def wait(state: RunState, phase: Literal["plan", "execute"]) -> tuple[Step, dict[str, Any], Update | None]:
            """The step with the tokens that were used, the result, and an update when the harness failed."""
            step = _current_step(state, node)
            result: dict[str, Any] = interrupt(
                {
                    "waitFor": "harness",
                    "stepId": step["stepId"],
                    "nodeId": node.id,
                    "phase": phase,
                    "harness": harness,
                }
            )
            counts, used = _tokens(step, result)
            step = {**step, **counts}
            failed = None
            if result.get("error") and not goes_on:
                failed = {**self._fail(step, f'"{label}" failed: {result["error"]}'), "tokens": used}
            return step, {**result, "tokens": used}, failed

        async def plan(state: RunState) -> Update:
            return await begin(state, "plan")

        async def plan_wait(state: RunState) -> Update:
            step, result, failed = wait(state, "plan")
            if not failed and result.get("error"):  # It changed nothing yet, so there is nothing to check.
                return {**accepted(state, {**step, "error": str(result["error"])}), "tokens": result["tokens"]}
            return failed or {
                "steps": [{**step, "plan": str(result.get("plan") or "")}],
                "tokens": result["tokens"],
                "asked_at": {node.id: iso(self.clock())},
            }

        async def approve(state: RunState) -> Update:
            step = _current_step(state, node)
            question = f'Approve the plan for "{label}"?'
            decision, pause = self._ask(state, node.id, step["stepId"], "plan", question, step["plan"])
            if decision["approved"]:
                return {**pause, "steps": [{**step, "approval": decision}]}
            message = _refusal(f'The plan for "{label}" was rejected', decision)
            return {**pause, **self._fail(step, message, "blocked", approval=decision)}

        async def execute(state: RunState) -> Update:
            if not data.require_plan_approval:
                return await begin(state, "execute")
            step = _current_step(state, node)
            problem = over_budget(self.spec.budget, state, self.clock(), new_step=False)
            return self._fail(step, problem) if problem else await request(state, step, "execute")

        async def execute_wait(state: RunState) -> Update:
            step, result, failed = wait(state, "execute")
            if failed:
                return failed
            work = {
                **step,
                "output": str(result.get("output") or ""),
                "model": result.get("model"),
                "skillsUsed": list(result.get("skillsUsed") or []),
                "changedFiles": list(result.get("changedFiles") or []),
                "toolCalls": result.get("toolCalls"),
            }
            if result.get("error"):
                work |= {"output": None, "error": str(result["error"])}
            return {"steps": [work], "tokens": result["tokens"]}

        def accepted(state: RunState, step: Step) -> Update:
            """The end of the step. Only now the steps after it get to see what it did."""
            status = "failed" if step["error"] else "succeeded"
            return {"steps": [self._finish(step, status)], "variables": after(state, step)}

        async def policy(state: RunState) -> Update:
            step = _current_step(state, node)
            verdict = await self._policies(PolicyRequest(step["stepId"], label, tuple(state["steps"])))
            if verdict.blocked:
                return self._fail(step, verdict.blocked, "blocked")
            asked = self._asked(node.id, verdict)
            return asked if verdict.question else {**asked, **accepted(state, step)}

        async def policy_wait(state: RunState) -> Update:
            step = _current_step(state, node)
            asked = (state.get("policy") or {}).get(node.id)
            if not asked:
                return {}
            decision, pause = self._ask(state, node.id, step["stepId"], "policy", **asked)
            if decision["approved"]:
                return {**pause, **accepted(state, step)}
            message = _refusal(f'What the rules found in "{label}" was not approved', decision)
            return {**pause, **self._fail(step, message, "blocked")}

        phases: dict[str, Action] = {
            "execute": execute,
            "execute-wait": unless_done(execute_wait),
            "policy": unless_done(policy),
            "policy-wait": unless_done(policy_wait),
        }
        if not data.require_plan_approval:
            return phases
        return {
            "plan": plan,
            "plan-wait": unless_done(plan_wait),
            "approve": unless_done(approve),
            **phases,
            "execute": unless_done(execute),
        }

    def _ask(
        self,
        state: RunState,
        key: str,
        step_id: str,
        kind: Literal["plan", "approval", "policy"],
        question: str,
        context: str | None,
        **more: str,
    ) -> tuple[dict[str, Any], Update]:
        """Waits for a person. Gives the decision, and an update with the time it took. `key` is where `asked_at` has
        the time of the question."""
        if self.unattended and kind != "policy":
            return dict(BY_PLATFORM), {}
        answer: dict[str, Any] = interrupt(
            {"waitFor": "person", "stepId": step_id, "kind": kind, "question": question, "context": context, **more}
        )
        decision = {
            "approved": answer.get("approved") is True,
            "comment": answer.get("comment"),
            "decidedBy": answer.get("decidedBy"),
        }
        return decision, {"pauses": [[state["asked_at"][key], iso(self.clock())]]}

    def _approval(self, node: ApprovalNode) -> dict[str, Action]:
        async def ask(state: RunState) -> Update:
            step, refused = self._start(state, node)
            if done := _done_before(step, state):
                variables = {node.data.output_var: done["approval"]} if node.data.output_var else {}
                return {"steps": [done], "variables": variables}
            return refused or {"steps": [step], "asked_at": {node.id: step["startedAt"]}}

        async def wait(state: RunState) -> Update:
            step = _current_step(state, node)
            if is_taken_over(step):
                return {}
            work = _latest_agent_step(state)
            context = _outcome(work) if work else None
            decision, pause = self._ask(state, node.id, step["stepId"], "approval", node.data.question, context)
            if not decision["approved"] and not self._handles_no(node):
                message = _refusal(f'"{node.label or node.id}" was rejected', decision)
                return {**pause, **self._fail(step, message, "blocked", approval=decision)}
            variables: dict[str, Any] = {node.data.output_var: decision} if node.data.output_var else {}
            if decision["approved"] and state["variables"].get(FINDINGS):
                variables[FINDINGS] = None  # The person knows that the tests fail, and wants to go on.
            return {**pause, "steps": [self._finish(step, approval=decision)], "variables": variables}

        return {"ask": ask, "wait": wait}

    def _gate(self, node: GateNode) -> Action:
        async def run(state: RunState) -> Update:
            step, refused = self._start(state, node)
            done = _done_before(step, state)
            if done and (done["gatePass"] or self._handles_no(node)):
                findings = done.pop("findings", None)
                return self._judged(state, node, done, done["gatePass"], done["gateReason"], findings, 0)
            if refused:
                return refused
            work = _latest_agent_step(state)
            request = GateRequest(
                step_id=step["stepId"],
                node_id=node.id,
                stage=node.data.sdlc_step or self._stage(work) or DEFAULT_STAGE,
                output=_outcome(work),
                tests=node.data.tests,
            )
            label = node.label or node.id
            try:
                verdict = await self.hooks.evaluate_gate(request)
            except Exception:
                logger.exception("Gate %s could not be evaluated", request.step_id)
                return self._fail(step, f'"{label}" could not be evaluated.')
            used = 0
            if verdict.tokens_in or verdict.tokens_out:
                counts, used = _tokens(step, {"tokensIn": verdict.tokens_in, "tokensOut": verdict.tokens_out})
                step = {**step, **counts}
            result: dict[str, Any] = {"gatePass": verdict.passed, "gateReason": verdict.reason}
            if not verdict.passed and not self._handles_no(node):
                message = f'"{label}" did not pass: {verdict.reason}'
                return {**self._fail(step, message, "blocked", **result), "tokens": used}
            step = self._finish(step, **result)
            return self._judged(state, node, step, verdict.passed, verdict.reason, verdict.findings, used)

        return run

    @staticmethod
    def _judged(
        state: RunState,
        node: GateNode,
        step: Step,
        passed: bool,
        reason: str,
        findings: dict[str, Any] | None,
        used: int,
    ) -> Update:
        """What a verdict leaves for the steps after the gate."""
        attempt = sum(item["nodeId"] == node.id for item in state["steps"]) + 1
        # A condition can end a loop with `attempt`: Local.Tests.attempt < 4
        variable = {"pass": passed, "reason": reason, "attempt": attempt}
        variables: dict[str, Any] = {node.data.output_var: variable} if node.data.output_var else {}
        if findings or (passed and state["variables"].get(FINDINGS)):
            variables[FINDINGS] = findings
        return {"steps": [step], "variables": variables, "tokens": used}

    def _stage(self, step: Step | None) -> SdlcStep | None:
        node = self.graph.nodes[step["nodeId"]] if step else None
        return node.data.sdlc_step if isinstance(node, AgentNode) else None

    def _set_variable(self, node: SetVariableNode) -> Action:
        value = parse_value(node.data.value)

        async def run(state: RunState) -> Update:
            step, refused = self._start(state, node)
            variables = {node.data.variable: value(readable(state))}
            return refused or {"steps": [self._finish(step)], "variables": variables}

        return run

    def _goto(self, node: GotoNode) -> Action:
        async def run(state: RunState) -> Update:
            step, refused = self._start(state, node)
            return refused or {"steps": [self._finish(step)]}

        return run


def _refusal(what: str, decision: dict[str, Any]) -> str:
    return f"{what}: {decision['comment']}" if decision["comment"] else f"{what}."
