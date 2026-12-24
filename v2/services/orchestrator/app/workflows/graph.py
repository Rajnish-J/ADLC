"""The shape of a workflow: which node leads where, and where parallel branches meet.

After a node, every edge to a node that is not a condition is followed, so several of them run in parallel. Of the
conditions after a node, only the first one that holds is followed.
"""

from collections import Counter
from collections.abc import Collection, Iterator

from app.workflows.spec import ConditionNode, EndNode, GotoNode, TriggerNode, WorkflowNode, WorkflowSpec

BRANCH_ORDER = {"IF": 0, "ELSE_IF": 1, "ELSE": 2}


class Graph:
    """Expects unique node ids. Leaves out edges to or from nodes that do not exist."""

    def __init__(self, spec: WorkflowSpec) -> None:
        self.nodes: dict[str, WorkflowNode] = {node.id: node for node in spec.nodes}
        self._targets: dict[str, list[str]] = {id: [] for id in self.nodes}
        links = [(edge.source, edge.target) for edge in spec.edges]
        links += [(node.id, node.data.target_id) for node in spec.nodes if isinstance(node, GotoNode)]
        for source, target in links:
            if source in self.nodes and target in self.nodes:
                self._targets[source].append(target)

    def targets(self, id: str) -> list[str]:
        """Where the node leads, conditions included."""
        return self._targets[id]

    def steps_after(self, id: str) -> list[str]:
        """The targets that are not conditions."""
        return [target for target in self._targets[id] if not isinstance(self.nodes[target], ConditionNode)]

    def conditions_after(self, id: str) -> list[ConditionNode]:
        """In the order in which they are tried: IF, every ELSE_IF in the order of its edges, then ELSE."""
        after = [node for target in self._targets[id] if isinstance(node := self.nodes[target], ConditionNode)]
        return sorted(after, key=lambda node: BRANCH_ORDER[node.data.branch])

    def reachable(self, start: str, stop: str | None = None) -> set[str]:
        """Every node a walk from `start` can get to, `start` included. The walk does not go on from `stop`."""
        found = {start}
        waiting = [start]
        while waiting:
            id = waiting.pop()
            if id != stop:
                fresh = set(self._targets[id]) - found
                found |= fresh
                waiting += fresh
        return found

    def joins(self) -> set[str]:
        """The steps at which parallel branches can meet: they have several ways in, from both sides of a fork."""
        shared: set[str] = set()
        for fork in self.nodes:
            sides = [self.reachable(step, stop=fork) for step in self.steps_after(fork)]
            conditions = [self.reachable(condition.id, stop=fork) for condition in self.conditions_after(fork)]
            if conditions:  # Only one of them is followed, so together they are one side.
                sides.append(set().union(*conditions))
            sides_reaching = Counter(id for side in sides for id in side)
            shared |= {id for id, count in sides_reaching.items() if count > 1}
        return {
            id
            for id in shared
            if not isinstance(self.nodes[id], ConditionNode | TriggerNode | EndNode) and len(self._steps_before(id)) > 1
        }

    def _steps_before(self, id: str) -> set[str]:
        """The steps that lead to this one, directly or through conditions."""
        before: set[str] = set()
        seen = {id}
        waiting = [id]
        while waiting:
            target = waiting.pop()
            for source, targets in self._targets.items():
                if target not in targets:
                    continue
                if not isinstance(self.nodes[source], ConditionNode):
                    before.add(source)
                elif source not in seen:
                    seen.add(source)
                    waiting.append(source)
        return before

    def earlier(self, ids: Collection[str], start: str) -> dict[str, set[str]]:
        """For each of these nodes, the others that come before it on a way from `start` without going back."""
        forward: dict[str, list[str]] = {}
        path = {start}
        stack: list[tuple[str, Iterator[str]]] = [(start, iter(self._targets[start]))]
        finished: list[str] = []
        forward[start] = []
        while stack:
            id, targets = stack[-1]
            target = next(targets, None)
            if target is None:
                stack.pop()
                path.discard(id)
                finished.append(id)
            elif target not in path:  # An edge back into the path closes a loop.
                forward[id].append(target)
                if target not in forward:
                    forward[target] = []
                    path.add(target)
                    stack.append((target, iter(self._targets[target])))
        before: dict[str, set[str]] = {id: set() for id in forward}
        for id in reversed(finished):  # Without the edges back, this order has every node before its targets.
            for target in forward[id]:
                before[target] |= before[id] | ({id} if id in ids else set())
        return {id: before.get(id, set()) for id in ids}
