"""The rules about a whole workflow. The models in app/workflows/spec.py check the shape of each part.

A workflow can be saved with problems, because its author may not be done. It cannot run with them.
"""

from collections import Counter
from collections.abc import Collection, Iterator, Mapping
from dataclasses import dataclass
from typing import Literal

from app.workflows.conditions import ExpressionError, is_variable_name, parse_expression, parse_value
from app.workflows.graph import Graph
from app.workflows.prompts import reference_problems
from app.workflows.spec import (
    AgentNode,
    ApprovalNode,
    ConditionNode,
    EndNode,
    GateNode,
    GotoNode,
    SetVariableNode,
    TriggerNode,
    WorkflowNode,
    WorkflowSpec,
)

ProblemCode = Literal[
    "duplicate_id",
    "id_too_long",
    "trigger_count",
    "no_end",
    "dangling_edge",
    "bad_edge",
    "bad_goto",
    "dead_end",
    "unreachable",
    "bad_condition",
    "condition_loop",
    "bad_variable",
    "bad_value",
    "missing_agent",
    "unknown_agent",
    "unknown_tool",
    "bad_prompt",
]

# The id of a step is the id of its node and a number, and an approval may name a step of at most 200 characters.
MAX_RUNNABLE_ID = 190


@dataclass(frozen=True)
class Problem:
    code: ProblemCode
    message: str
    """For the author of the workflow."""
    node_id: str | None = None


class InvalidWorkflowError(ValueError):
    def __init__(self, problems: list[Problem]) -> None:
        super().__init__("\n".join(problem.message for problem in problems))
        self.problems = problems


def validate_workflow(
    spec: WorkflowSpec, agents: Collection[str], tools: Mapping[str, Collection[str]] | None = None
) -> list[Problem]:
    """Everything that stops the workflow from running. `agents` holds the slugs that the project can use, and `tools`
    what each of them lists: a step can leave out tools of its agent, and cannot add any."""
    unknown = [
        Problem("unknown_agent", f'{_name(node)} uses the agent "{slug}", which this project does not have.', node.id)
        for node in spec.nodes
        if isinstance(node, AgentNode) and (slug := node.data.agent_slug) is not None and slug not in agents
    ]
    return [*graph_problems(spec), *unknown, *_tools(spec, tools or {})]


def _tools(spec: WorkflowSpec, listed: Mapping[str, Collection[str]]) -> Iterator[Problem]:
    for node in spec.nodes:
        if not isinstance(node, AgentNode) or (slug := node.data.agent_slug) is None or slug not in listed:
            continue
        added = [tool for tool in node.data.tools or [] if tool not in listed[slug]]
        if added:
            message = f"{_name(node)} names tools that its agent does not have: {', '.join(added)}."
            yield Problem("unknown_tool", message, node.id)


def graph_problems(spec: WorkflowSpec) -> list[Problem]:
    """The problems that can be found in the workflow alone."""
    problems = [*_ids(spec), *_edges(spec), *(problem for node in spec.nodes for problem in _settings(node))]
    # With two nodes of the same id, it is not clear where an edge leads.
    if not any(problem.code == "duplicate_id" for problem in problems):
        problems += _paths(spec)
    return problems


def _name(node: WorkflowNode) -> str:
    return f'"{node.label.strip() or node.id}"'


def _ids(spec: WorkflowSpec) -> Iterator[Problem]:
    for id, count in Counter(node.id for node in spec.nodes).items():
        if count > 1:
            yield Problem("duplicate_id", f'{count} nodes have the id "{id}".', id)
        if len(id) > MAX_RUNNABLE_ID:
            yield Problem("id_too_long", f'The id "{id[:40]}…" is longer than {MAX_RUNNABLE_ID} characters.', id)
    triggers = sum(isinstance(node, TriggerNode) for node in spec.nodes)
    if triggers != 1:
        yield Problem("trigger_count", f"A workflow needs exactly one trigger. This one has {triggers}.")
    if not any(isinstance(node, EndNode) for node in spec.nodes):
        yield Problem("no_end", "A workflow needs an end.")


def _edges(spec: WorkflowSpec) -> Iterator[Problem]:
    nodes = {node.id: node for node in spec.nodes}
    for (source, target), count in Counter((edge.source, edge.target) for edge in spec.edges).items():
        missing = [id for id in dict.fromkeys((source, target)) if id not in nodes]
        if missing:
            names = " and ".join(f'"{id}"' for id in missing)
            message = f'The edge from "{source}" to "{target}" refers to {names}, which does not exist.'
            yield Problem("dangling_edge", message, source if source in nodes else None)
            continue
        start, end = nodes[source], nodes[target]
        if count > 1:
            yield Problem("bad_edge", f"{_name(start)} is joined to {_name(end)} more than once.", source)
        if source == target:
            yield Problem("bad_edge", f"{_name(start)} leads to itself.", source)
        elif isinstance(end, TriggerNode):
            yield Problem("bad_edge", f"{_name(start)} leads back to the trigger. Nothing can.", source)
        if isinstance(start, EndNode | GotoNode):
            what = "an end" if isinstance(start, EndNode) else "a goto, which has a target instead"
            yield Problem("bad_edge", f"{_name(start)} is {what}, so no edge can leave it.", source)

    with_edge = {edge.source for edge in spec.edges}
    for node in spec.nodes:
        if isinstance(node, GotoNode):
            goal = nodes.get(node.data.target_id)
            if goal is None:
                message = f'{_name(node)} goes to "{node.data.target_id}", which does not exist.'
                yield Problem("bad_goto", message, node.id)
            elif goal.id == node.id or isinstance(goal, TriggerNode):
                yield Problem("bad_goto", f"{_name(node)} cannot go to itself or to the trigger.", node.id)
        elif not isinstance(node, EndNode) and node.id not in with_edge:
            yield Problem("dead_end", f"{_name(node)} leads nowhere. Join it to the next step or to an end.", node.id)


def _settings(node: WorkflowNode) -> Iterator[Problem]:
    if isinstance(node, AgentNode) and node.data.agent_slug is None:
        yield Problem("missing_agent", f"{_name(node)} has no agent.", node.id)
    if isinstance(node, ConditionNode):
        yield from _predicate(node)
    if isinstance(node, SetVariableNode):
        try:
            parse_value(node.data.value)
        except ExpressionError as error:
            yield Problem("bad_value", f"The value of {_name(node)} cannot be read: {error}.", node.id)
    variable: str | None = None
    if isinstance(node, SetVariableNode):
        variable = node.data.variable
    elif isinstance(node, AgentNode | GateNode | ApprovalNode):
        variable = node.data.output_var
    if variable is not None and not is_variable_name(variable):
        message = f'{_name(node)} sets "{variable}", which is not a variable name such as Local.Result.'
        yield Problem("bad_variable", message, node.id)


def _predicate(node: ConditionNode) -> Iterator[Problem]:
    branch, predicate = node.data.branch, node.data.predicate
    if branch == "ELSE":
        if predicate is not None:
            yield Problem("bad_condition", f"{_name(node)} is an ELSE, which has no predicate.", node.id)
    elif predicate is None:
        yield Problem("bad_condition", f"{_name(node)} needs a predicate.", node.id)
    else:
        try:
            parse_expression(predicate)
        except ExpressionError as error:
            yield Problem("bad_condition", f"The predicate of {_name(node)} cannot be read: {error}.", node.id)


def _paths(spec: WorkflowSpec) -> Iterator[Problem]:
    graph = Graph(spec)
    for node in spec.nodes:
        branches = Counter(condition.data.branch for condition in graph.conditions_after(node.id))
        if branches and branches["IF"] != 1:
            message = f"The conditions after {_name(node)} need exactly one IF. There are {branches['IF']}."
            yield Problem("bad_condition", message, node.id)
        if branches["ELSE"] > 1:
            yield Problem("bad_condition", f"There is more than one ELSE after {_name(node)}.", node.id)

    kinds = {node.id: node.kind for node in spec.nodes}
    for node in spec.nodes:
        if isinstance(node, AgentNode) and node.data.prompt is not None:
            # In a loop, a step also comes before itself.
            before = {id for id in graph.nodes if any(node.id in graph.reachable(next) for next in graph.targets(id))}
            for problem in reference_problems(node.data.prompt, kinds, before):
                yield Problem("bad_prompt", f"In the prompt of {_name(node)}, {problem}.", node.id)

    looping = _condition_loop(graph)
    if looping:
        names = ", ".join(_name(graph.nodes[id]) for id in looping)
        yield Problem("condition_loop", f"These conditions lead to each other without a step between: {names}.")

    triggers = [node.id for node in spec.nodes if isinstance(node, TriggerNode)]
    if len(triggers) != 1:
        return
    reached = graph.reachable(triggers[0])
    for node in spec.nodes:
        if node.id not in reached:
            yield Problem("unreachable", f"{_name(node)} cannot be reached from the trigger.", node.id)
    ends = [node.id for node in spec.nodes if isinstance(node, EndNode)]
    if ends and reached.isdisjoint(ends):
        yield Problem("no_end", "No end can be reached from the trigger.")


def _condition_loop(graph: Graph) -> list[str]:
    """The conditions in or before a loop of conditions, which would never come to a step."""
    left = {
        id: {target for target in graph.targets(id) if isinstance(graph.nodes[target], ConditionNode)}
        for id, node in graph.nodes.items()
        if isinstance(node, ConditionNode)
    }
    while done := {id for id, targets in left.items() if not targets & left.keys()}:
        left = {id: targets for id, targets in left.items() if id not in done}
    return list(left)
