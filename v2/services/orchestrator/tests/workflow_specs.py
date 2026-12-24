"""Builds workflow specs for the tests."""

from typing import Any

from app.workflows.spec import WorkflowSpec, parse_spec

Node = dict[str, Any]


def node(id: str, kind: str, **data: Any) -> Node:
    return {"id": id, "kind": kind, "label": id.capitalize(), "data": data}


START = node("start", "trigger")
DONE = node("done", "end")


def agent(id: str, *, plan: bool = False, **data: Any) -> Node:
    return node(id, "agent", **{"agentSlug": "planner", "requirePlanApproval": plan, **data})


def when(id: str, predicate: str | None = None, branch: str = "IF") -> Node:
    return node(id, "condition", branch=branch, predicate=predicate)


def otherwise(id: str) -> Node:
    return when(id, None, "ELSE")


def put(id: str, variable: str = "Local.X", value: str = "x") -> Node:
    return node(id, "set-variable", variable=variable, value=value)


def workflow(nodes: list[Node], *paths: str, **budget: Any) -> WorkflowSpec:
    """`paths` are written as "start plan done". The trigger and the end are added when they are not given."""
    ids = {item["id"] for item in nodes}
    ends = [item for item in (START, DONE) if item["id"] not in ids]
    pairs = [pair for path in paths for pair in zip(path.split(), path.split()[1:], strict=False)]
    return parse_spec(
        {
            "specVersion": 1,
            "name": "Example",
            "description": "",
            "nodes": [*nodes, *ends],
            "edges": [{"source": source, "target": target} for source, target in pairs],
            "budget": {"maxSteps": 50, "timeoutMs": 300_000, "maxTokens": None, **budget},
        }
    )


def in_a_row(*nodes: Node, **budget: Any) -> WorkflowSpec:
    return workflow(list(nodes), " ".join(["start", *(item["id"] for item in nodes), "done"]), **budget)
