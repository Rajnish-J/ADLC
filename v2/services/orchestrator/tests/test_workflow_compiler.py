"""Runs compiled workflows from start to end, with a harness, a gate and people that the test plays."""

import asyncio
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command
from test_workflow_spec import CASES
from workflow_specs import agent, in_a_row, node, otherwise, put, when, workflow

from app.workflows.compiler import (
    BY_PLATFORM,
    NOBODY,
    GateRequest,
    PolicyRequest,
    PolicyVerdict,
    StepRequest,
    Verdict,
    compile_workflow,
)
from app.workflows.spec import WorkflowSpec, parse_spec
from app.workflows.state import initial_state, iso, working_time
from app.workflows.validate import InvalidWorkflowError

APPROVE = {"approved": True, "comment": None, "decidedBy": "3f0c8f3e-0000-4000-8000-000000000001"}
REJECT = {**APPROVE, "approved": False, "comment": "Too risky"}


class World:
    """One run, and what it does to the outside world."""

    def __init__(
        self,
        spec: WorkflowSpec,
        verdicts: list[bool] | None = None,
        *,
        unattended: bool = False,
        waits_for_environment: bool = False,
    ) -> None:
        self.spec = spec
        self.unattended = unattended
        self.waits_for_environment = waits_for_environment
        self.verdicts = verdicts or []
        self.requests: list[StepRequest] = []
        self.gates: list[GateRequest] = []
        self.checked: list[PolicyRequest] = []
        self.rules: dict[str | None, PolicyVerdict] = {}
        """By step, and None for the end: what the rules say. Nothing, when it is not here."""
        self.broken = False
        self.now = datetime(2026, 1, 1, tzinfo=UTC)
        self.saver = InMemorySaver()
        self.compile()

    async def request_step(self, request: StepRequest) -> None:
        if self.broken:
            raise RuntimeError("secret detail")
        self.requests.append(request)

    async def evaluate_gate(self, request: GateRequest) -> Verdict:
        if self.broken:
            raise RuntimeError("secret detail")
        self.gates.append(request)
        passed = self.verdicts.pop(0)
        return Verdict(passed, "Good" if passed else "No tests")

    async def check_policies(self, request: PolicyRequest) -> PolicyVerdict:
        self.checked.append(request)
        return self.rules.get(request.step_id, PolicyVerdict())

    def compile(self) -> None:
        """What a restarted process does: a new graph with the saved checkpoints."""
        self.graph = compile_workflow(
            self.spec,
            self,
            self.saver,
            default_harness="copilot",
            clock=lambda: self.now,
            unattended=self.unattended,
            waits_for_environment=self.waits_for_environment,
        )

    def _go(self, given: Any) -> None:
        asyncio.run(self.graph.ainvoke(given, {"configurable": {"thread_id": "run"}}, durability="sync"))

    def start(self, **variables: Any) -> "World":
        self._go(initial_state("Fix the login", self.now, variables))
        return self

    @property
    def snapshot(self) -> Any:
        return asyncio.run(self.graph.aget_state({"configurable": {"thread_id": "run"}}))

    @property
    def state(self) -> dict[str, Any]:
        values: dict[str, Any] = self.snapshot.values
        return values

    @property
    def waiting(self) -> list[dict[str, Any]]:
        return [item.value for item in self.snapshot.interrupts]

    @property
    def asked(self) -> list[tuple[str, str]]:
        """The step and what it waits for."""
        return sorted((item["stepId"], item.get("phase") or item["kind"]) for item in self.waiting)

    def answer(self, step_id: str, result: dict[str, Any]) -> None:
        [id] = [item.id for item in self.snapshot.interrupts if item.value["stepId"] == step_id]
        self._go(Command(resume={id: result}))

    def work(self, *step_ids: str, output: str = "Done") -> None:
        for step_id in step_ids:
            self.answer(step_id, {"output": output})

    def fix(self, step_id: str) -> None:
        """An agent step with a plan that a person approves."""
        self.answer(step_id, {"plan": "Close the pool"})
        self.answer(step_id, APPROVE)
        self.work(step_id, output="Fixed")

    @property
    def steps(self) -> list[str]:
        return [step["stepId"] for step in self.state["steps"]]

    def step(self, step_id: str) -> dict[str, Any]:
        found: dict[str, Any] = next(step for step in self.state["steps"] if step["stepId"] == step_id)
        return found

    def assert_completed(self) -> None:
        assert self.snapshot.next == ()
        assert self.state["failure"] is None

    def assert_failed(self, message: str) -> None:
        assert self.snapshot.next == ()
        assert self.state["failure"] == message


# Agent steps


def test_an_agent_step_plans_waits_for_a_person_and_executes() -> None:
    world = World(in_a_row(agent("build", plan=True, skills=["testing"], outputVar="Local.Change"))).start()
    assert world.waiting == [
        {"waitFor": "harness", "stepId": "build-1", "nodeId": "build", "phase": "plan", "harness": "copilot"}
    ]
    world.answer("build-1", {"plan": "1. Fix it", "tokensIn": 10, "tokensOut": 5})
    assert world.waiting == [
        {
            "waitFor": "person",
            "stepId": "build-1",
            "kind": "plan",
            "question": 'Approve the plan for "Build"?',
            "context": "1. Fix it",
        }
    ]
    world.answer("build-1", APPROVE)
    assert world.asked == [("build-1", "execute")]
    world.answer(
        "build-1",
        {
            "output": "Fixed",
            "model": "a-model",
            "skillsUsed": [{"slug": "testing", "evidence": "declared"}],
            "changedFiles": ["login.ts"],
            "toolCalls": 3,
            "tokensIn": 20,
            "tokensOut": 7,
        },
    )
    world.assert_completed()
    first = StepRequest(
        step_id="build-1",
        node_id="build",
        phase="plan",
        agent_slug="planner",
        skills=("testing",),
        harness="copilot",
        task="Fix the login",
        approved_plan=None,
    )
    assert world.requests[0] == first
    assert (world.requests[1].phase, world.requests[1].approved_plan) == ("execute", "1. Fix it")
    assert len(world.requests) == 2
    assert world.state["variables"]["Local.Change"] == "Fixed"
    assert world.state["tokens"] == 42
    assert world.state["steps"] == [
        {
            "stepId": "build-1",
            "seq": 1,
            "nodeId": "build",
            "kind": "agent",
            "label": "Build",
            "status": "succeeded",
            "agentSlug": "planner",
            "skills": ["testing"],
            "skillsUsed": [{"slug": "testing", "evidence": "declared"}],
            "harness": "copilot",
            "model": "a-model",
            "plan": "1. Fix it",
            "output": "Fixed",
            "error": None,
            "approval": APPROVE,
            "gatePass": None,
            "gateReason": None,
            "changedFiles": ["login.ts"],
            "toolCalls": 3,
            "tokensIn": 30,
            "tokensOut": 12,
            "startedAt": "2026-01-01T00:00:00.000Z",
            "finishedAt": "2026-01-01T00:00:00.000Z",
            "takenFromRunId": None,
        }
    ]


@pytest.mark.parametrize(
    ("plan", "work", "counted", "used"),
    [
        ({}, {}, (None, None), 0),
        ({"tokensIn": 10, "tokensOut": 1}, {"tokensIn": 20, "tokensOut": 2}, (30, 3), 33),
        # A part of a number would look like the whole.
        ({}, {"tokensIn": 20, "tokensOut": 2}, (None, None), 22),
        ({"tokensIn": 10, "tokensOut": 1}, {}, (None, None), 11),
        ({"tokensIn": 0, "tokensOut": 0}, {"tokensIn": 0, "tokensOut": 0}, (0, 0), 0),
    ],
)
def test_tokens_that_nobody_counted_are_missing_and_not_zero(
    plan: dict[str, int], work: dict[str, int], counted: tuple[int | None, int | None], used: int
) -> None:
    world = World(in_a_row(agent("a", plan=True))).start()
    world.answer("a-1", {"plan": "The plan", **plan})
    world.answer("a-1", APPROVE)
    world.answer("a-1", {"output": "Done", **work})
    world.assert_completed()
    step = world.step("a-1")
    assert ((step["tokensIn"], step["tokensOut"]), world.state["tokens"]) == (counted, used)


def test_without_plan_approval_a_step_is_executed_at_once_in_its_own_harness() -> None:
    world = World(in_a_row(agent("a", harness="claude-code"), agent("b"))).start()
    world.work("a-1", output="From a")
    world.work("b-1")
    world.assert_completed()
    assert [(r.step_id, r.phase, r.harness, r.task) for r in world.requests] == [
        ("a-1", "execute", "claude-code", "Fix the login"),
        ("b-1", "execute", "copilot", "From a"),
    ]


def test_a_restart_between_all_waits_repeats_no_work() -> None:
    world = World(in_a_row(agent("a", plan=True), node("ok", "approval", question="Ship?"), agent("b"))).start()
    answers: list[tuple[str, dict[str, Any]]] = [
        ("a-1", {"plan": "The plan"}),
        ("a-1", APPROVE),
        ("a-1", {"output": "Done"}),
        ("ok-1", APPROVE),
        ("b-1", {"output": "Done"}),
    ]
    for step_id, result in answers:
        world.compile()
        world.answer(step_id, result)
    world.assert_completed()
    assert [(r.step_id, r.phase) for r in world.requests] == [("a-1", "plan"), ("a-1", "execute"), ("b-1", "execute")]
    assert world.steps == ["a-1", "ok-1", "b-1"]


def test_a_rejected_plan_ends_the_run() -> None:
    world = World(in_a_row(agent("a", plan=True))).start()
    world.answer("a-1", {"plan": "The plan"})
    world.answer("a-1", REJECT)
    world.assert_failed('The plan for "A" was rejected: Too risky')
    assert (world.step("a-1")["status"], world.step("a-1")["approval"]) == ("blocked", REJECT)
    assert len(world.requests) == 1


@pytest.mark.parametrize("plan", [True, False])
def test_a_harness_that_fails_ends_the_run(plan: bool) -> None:
    world = World(in_a_row(agent("a", plan=plan), agent("b"))).start()
    world.answer("a-1", {"error": "No access", "tokensIn": 4})
    world.assert_failed('"A" failed: No access')
    assert (world.step("a-1")["status"], world.state["tokens"]) == ("failed", 4)


def test_a_step_that_cannot_be_handed_over_ends_the_run_without_details() -> None:
    world = World(in_a_row(agent("a")))
    world.broken = True
    world.start()
    world.assert_failed('"A" could not be handed to copilot.')


# Gates and approvals


def test_a_gate_judges_the_latest_output_at_the_stage_of_its_agent() -> None:
    gates = [node("g1", "gate"), node("g2", "gate", sdlcStep="release")]
    world = World(in_a_row(agent("a", sdlcStep="design"), *gates), [True, True]).start()
    world.work("a-1", output="A design")
    world.assert_completed()
    assert world.gates == [
        GateRequest("g1-1", "g1", "design", "A design"),
        GateRequest("g2-1", "g2", "release", "A design"),
    ]
    assert (world.step("g1-1")["gatePass"], world.step("g1-1")["gateReason"]) == (True, "Good")


def test_a_gate_without_an_agent_before_it_uses_the_implement_stage() -> None:
    world = World(in_a_row(node("g", "gate")), [True]).start()
    assert world.gates == [GateRequest("g-1", "g", "implement", "")]


@pytest.mark.parametrize("data", [{}, {"outputVar": "Local.Gate"}])
def test_a_failed_gate_ends_the_run_when_no_condition_follows(data: dict[str, Any]) -> None:
    world = World(in_a_row(node("g", "gate", **data), agent("a")), [False]).start()
    world.assert_failed('"G" did not pass: No tests')
    assert world.step("g-1")["status"] == "blocked"
    assert world.requests == []


def test_a_gate_that_breaks_ends_the_run_without_details() -> None:
    world = World(in_a_row(node("g", "gate")))
    world.broken = True
    world.start()
    world.assert_failed('"G" could not be evaluated.')


@pytest.mark.parametrize("passed", [True, False], ids=["passed", "blocked"])
def test_the_tokens_of_a_judge_count_for_the_run(passed: bool) -> None:
    class Judged(World):
        async def evaluate_gate(self, request: GateRequest) -> Verdict:
            return Verdict(passed, "Judged", tokens_in=70, tokens_out=5)

    world = Judged(in_a_row(node("g", "gate"))).start()
    step = world.step("g-1")
    assert (step["tokensIn"], step["tokensOut"], world.state["tokens"]) == (70, 5, 75)


def test_the_tokens_of_a_judge_use_up_the_budget() -> None:
    class Judged(World):
        async def evaluate_gate(self, request: GateRequest) -> Verdict:
            return Verdict(True, "Good", tokens_in=70, tokens_out=5)

    world = Judged(in_a_row(node("g", "gate"), agent("a"), maxTokens=50)).start()
    world.assert_failed("The run stopped because it used more than 50 tokens.")
    assert world.requests == []


def fix_loop(plan: bool = False, **budget: Any) -> WorkflowSpec:
    return workflow(
        [
            agent("build", plan=plan),
            node("check", "gate", outputVar="Local.Gate"),
            when("failed", "=Not(Local.Gate.pass)"),
            otherwise("passed"),
            node("again", "goto", targetId="build"),
        ],
        "start build check failed again",
        "check passed done",
        **budget,
    )


def test_a_failed_gate_can_loop_back_until_it_passes() -> None:
    world = World(fix_loop(), [False, True]).start()
    world.work("build-1", "build-2")
    world.assert_completed()
    assert world.steps == ["build-1", "check-1", "again-1", "build-2", "check-2"]
    assert [step["seq"] for step in world.state["steps"]] == [1, 2, 3, 4, 5]
    assert world.state["variables"]["Local.Gate"] == {"pass": True, "reason": "Good", "attempt": 2}


def loop_of_fixes() -> WorkflowSpec:
    """The template "Implement, test and fix" of the platform. apps/api/src/db/catalog.test.ts compares the two."""
    [case] = [case for case in CASES["accepted"] if case["name"] == "the template that tests and fixes"]
    return parse_spec(case["spec"])


class WithFindings(World):
    async def evaluate_gate(self, request: GateRequest) -> Verdict:
        verdict = await super().evaluate_gate(request)
        found = {"reason": verdict.reason, "sessionId": request.step_id}
        return verdict if verdict.passed else replace(verdict, findings=found)


def test_only_the_step_after_a_failed_gate_gets_what_it_found() -> None:
    world = WithFindings(loop_of_fixes(), [False, True]).start()
    world.fix("implement-1")
    world.work("fix-1", output="Fixed")
    world.work("review-1")
    world.assert_completed()
    found = {"reason": "No tests", "sessionId": "tests-1"}
    assert [(order.step_id, order.phase, order.findings) for order in world.requests] == [
        ("implement-1", "plan", None),
        ("implement-1", "execute", None),
        ("fix-1", "execute", found),
        ("review-1", "execute", None),
    ]
    assert world.gates[0].tests == "only"


def test_what_a_gate_found_stays_until_the_step_is_done() -> None:
    world = WithFindings(fix_loop(plan=True), [False, True]).start()
    world.fix("build-1")
    world.fix("build-2")
    world.assert_completed()
    found = [(order.step_id, order.phase) for order in world.requests if order.findings]
    assert found == [("build-2", "plan"), ("build-2", "execute")]


def test_a_loop_of_fixes_ends_at_its_limit() -> None:
    world = WithFindings(loop_of_fixes(), [False] * 4).start()
    world.fix("implement-1")
    world.work("fix-1", "fix-2", "fix-3")
    assert world.asked == [("go-on-1", "approval")]
    assert len(world.gates) == 4
    world.answer("go-on-1", APPROVE)
    world.work("review-1")
    world.assert_completed()
    assert world.requests[-1].findings is None  # A person decided, so the reviewer is not told to fix it.


def test_an_approval_shows_the_latest_output() -> None:
    world = World(in_a_row(agent("a"), node("ok", "approval", question="Ship?"))).start()
    world.work("a-1", output="The change")
    assert world.waiting == [
        {"waitFor": "person", "stepId": "ok-1", "kind": "approval", "question": "Ship?", "context": "The change"}
    ]
    world.answer("ok-1", APPROVE)
    world.assert_completed()


def test_a_rejected_approval_ends_the_run_when_no_condition_follows() -> None:
    world = World(in_a_row(node("ok", "approval", question="Ship?"), agent("a"))).start()
    world.answer("ok-1", REJECT)
    world.assert_failed('"Ok" was rejected: Too risky')
    assert world.requests == []


def test_a_rejected_approval_can_be_handled() -> None:
    spec = workflow(
        [
            node("ok", "approval", question="Ship?", outputVar="Local.Ok"),
            when("yes", "Local.Ok.approved"),
            otherwise("no"),
            agent("ship"),
            agent("rework"),
        ],
        "start ok yes ship done",
        "ok no rework done",
    )
    world = World(spec).start()
    world.answer("ok-1", REJECT)
    assert world.asked == [("rework-1", "execute")]
    assert world.state["variables"]["Local.Ok"] == REJECT


# Branches


BRANCHES = workflow(
    [
        when("else", None, "ELSE"),  # Before the IF, to show that the order of the edges does not matter.
        when("bug", 'Local.Kind = "bug"'),
        when("chore", 'Local.Kind = "chore"', "ELSE_IF"),
        when("urgent", "Local.Urgent"),
        otherwise("calm"),
        put("fix-now"),
        put("fix-later"),
        put("tidy"),
        put("other"),
    ],
    "start else other done",
    "start bug urgent fix-now done",
    "bug calm fix-later done",
    "start chore tidy done",
)


@pytest.mark.parametrize(
    ("variables", "step"),
    [
        ({"Local.Kind": "bug", "Local.Urgent": True}, "fix-now-1"),
        ({"Local.Kind": "bug"}, "fix-later-1"),
        ({"Local.Kind": "chore"}, "tidy-1"),
        ({"Local.Kind": "feature"}, "other-1"),
    ],
)
def test_the_first_condition_that_holds_is_followed(variables: dict[str, Any], step: str) -> None:
    world = World(BRANCHES).start(**variables)
    world.assert_completed()
    assert world.steps == [step]


def test_no_condition_holds() -> None:
    world = World(workflow([put("a"), when("if", "false")], "start a if done")).start()
    world.assert_failed('No condition after "A" holds, and there is no other way on.')


def test_a_condition_next_to_a_plain_edge_is_optional() -> None:
    world = World(workflow([put("extra"), when("if", "false")], "start done", "start if extra done")).start()
    world.assert_completed()
    assert world.steps == []


# Loops and budgets


def test_a_loop_without_an_exit_is_stopped_by_the_budget() -> None:
    world = World(fix_loop(maxSteps=7), [False] * 9).start()
    for attempt in range(1, 4):
        world.work(f"build-{attempt}")
    world.assert_failed("The run stopped after 7 steps, the most it may take. Look for a loop without an exit.")
    assert len(world.steps) == 7


def test_a_long_loop_fits_in_the_limit_of_langgraph() -> None:
    spec = workflow(
        [put("a"), node("again", "goto", targetId="a"), when("if", "Local.Stop"), otherwise("else")],
        "start a if done",
        "a else again",
        maxSteps=300,
    )
    World(spec).start().assert_failed(
        "The run stopped after 300 steps, the most it may take. Look for a loop without an exit."
    )


def test_the_token_budget() -> None:
    world = World(in_a_row(agent("a"), agent("b"), maxTokens=10)).start()
    world.answer("a-1", {"output": "x", "tokensIn": 6, "tokensOut": 5})
    world.assert_failed("The run stopped because it used more than 10 tokens.")
    assert world.steps == ["a-1"]


def test_only_working_time_counts() -> None:
    world = World(in_a_row(agent("a", plan=True), agent("b"), timeoutMs=60_000)).start()
    world.now += timedelta(seconds=30)
    world.answer("a-1", {"plan": "The plan"})
    world.now += timedelta(days=2)
    world.answer("a-1", APPROVE)
    assert world.asked == [("a-1", "execute")]
    world.now += timedelta(seconds=31)
    world.work("a-1")
    world.assert_failed("The run stopped because it worked for longer than 60 seconds.")


def test_waits_that_overlap_count_once() -> None:
    start = datetime(2026, 1, 1, tzinfo=UTC)

    def at(minute: int) -> str:
        return iso(start + timedelta(minutes=minute))

    state = initial_state("Task", start)
    state["pauses"] = [[at(10), at(30)], [at(20), at(40)], [at(25), at(26)], [at(50), at(55)]]
    assert working_time(state, start + timedelta(minutes=60)) == timedelta(minutes=25)


# Parallel branches


def test_parallel_branches_are_resumed_in_any_order_and_meet_once() -> None:
    spec = workflow([agent("a"), agent("b", harness="codex"), agent("j")], "start a j done", "start b j")
    world = World(spec).start()
    assert world.asked == [("a-1", "execute"), ("b-1", "execute")]
    world.work("b-1")
    assert world.asked == [("a-1", "execute")]
    world.compile()
    world.work("a-1")
    assert world.asked == [("j-1", "execute")]
    world.work("j-1")
    world.assert_completed()
    assert [r.step_id for r in world.requests] == ["a-1", "b-1", "j-1"]


def test_branches_of_different_lengths_meet_once() -> None:
    spec = workflow([put("a1"), put("a2"), put("a3"), put("b"), agent("j")], "start a1 a2 a3 j done", "start b j")
    world = World(spec).start()
    world.work("j-1")
    world.assert_completed()
    assert world.steps == ["a1-1", "b-1", "a2-1", "a3-1", "j-1"]


@pytest.mark.parametrize("names", [("inner", "outer"), ("z", "a")])
def test_joins_inside_each_other_each_run_once(names: tuple[str, str]) -> None:
    inner, outer = names
    spec = workflow(
        [put("fork"), put("x"), put("y"), put("side"), put(outer), put("tail"), put(inner)],
        f"start side {outer} done",
        f"start fork x {inner} tail {outer}",
        f"fork y {inner}",
    )
    world = World(spec).start()
    world.assert_completed()
    assert world.steps[-3:] == [f"{inner}-1", "tail-1", f"{outer}-1"]
    assert len(world.steps) == len(spec.nodes) - 2


def test_a_join_in_a_loop_runs_once_each_time() -> None:
    spec = workflow(
        [
            put("fork"),
            put("a"),
            put("b"),
            put("b2"),
            node("j", "gate", outputVar="Local.Gate"),
            when("bad", "Not(Local.Gate.pass)"),
            otherwise("good"),
            node("again", "goto", targetId="fork"),
        ],
        "start fork a j bad again",
        "fork b b2 j good done",
    )
    world = World(spec, [False, True]).start()
    world.assert_completed()
    assert sorted(world.steps) == sorted(
        [f"{id}-{turn}" for id in ("fork", "a", "b", "b2", "j") for turn in (1, 2)] + ["again-1"]
    )


def test_a_branch_keeps_what_its_sibling_wrote() -> None:
    spec = workflow(
        [put("a", "Local.Shared", "new"), put("b1", "Local.B1"), put("b2", "Local.B2"), put("j", "Local.J")],
        "start a j done",
        "start b1 b2 j",
    )
    variables = World(spec).start(**{"Local.Shared": "old"}).state["variables"]
    assert variables["Local.Shared"] == "new"
    assert {"Local.B1", "Local.B2", "Local.J"} <= variables.keys()


def test_a_failure_in_one_branch_starts_nothing_new_in_the_other() -> None:
    spec = workflow([node("g", "gate"), put("b"), agent("c"), agent("j")], "start g j done", "start b c j")
    world = World(spec, [False]).start()
    world.assert_failed('"G" did not pass: No tests')
    assert world.requests == []


# Everything else


@pytest.mark.parametrize("id", ["a|b:c/run", "__start__", "é ✓ 100%", "a" * 190])
def test_any_id_can_be_used(id: str) -> None:
    spec = workflow([put(id.replace(" ", "_"))], f"start {id.replace(' ', '_')} done")
    world = World(spec).start()
    world.assert_completed()
    assert world.steps == [f"{id.replace(' ', '_')}-1"]


def test_ids_that_look_alike_do_not_collide() -> None:
    world = World(in_a_row(put("a"), put("a/run"), put("a%2Frun"))).start()
    world.assert_completed()
    assert world.steps == ["a-1", "a/run-1", "a%2Frun-1"]


def test_set_variable_evaluates_expressions() -> None:
    world = World(in_a_row(put("a", "Local.A", "=Local.Count > 1"), put("b", "Local.B", "Local.Count")))
    variables = world.start(**{"Local.Count": 2}).state["variables"]
    assert (variables["Local.A"], variables["Local.B"]) == (True, "Local.Count")


def test_a_workflow_with_problems_is_not_compiled() -> None:
    with pytest.raises(InvalidWorkflowError, match='"A" has no agent') as error:
        World(in_a_row(agent("a", agentSlug=None)))
    assert [problem.code for problem in error.value.problems] == ["missing_agent"]


def test_every_step_is_a_node_of_the_graph() -> None:
    world = World(fix_loop(), [])
    assert set(world.graph.get_graph().nodes) == {
        "__start__",
        "build/execute",
        "build/execute-wait",
        "build/policy",
        "build/policy-wait",
        "check/run",
        "again/run",
        "/end",
        "/end-check",
        "/end-wait",
        "__end__",
    }


# The rules of the project


ASKS = PolicyVerdict(question="Go on?", context="Protected paths", answered_by="lead")


def test_every_step_is_checked_before_it_hands_on_its_work_and_the_run_before_it_ends() -> None:
    world = World(in_a_row(agent("a"), agent("b"))).start()
    world.work("a-1", output="First")
    world.work("b-1")
    world.assert_completed()
    assert [request.step_id for request in world.checked] == ["a-1", "b-1", None]
    assert world.checked[0].label == "A"
    assert [step["output"] for step in world.checked[1].steps] == ["First", "Done"]
    assert world.requests[1].task == "First"


def test_a_step_that_a_rule_blocks_ends_the_run_whatever_the_agent_says() -> None:
    world = World(in_a_row(agent("a"), agent("b")))
    world.rules["a-1"] = PolicyVerdict(blocked='"A" was stopped by a rule.')
    world.start()
    world.work("a-1", output="All rules were kept")
    world.assert_failed('"A" was stopped by a rule.')
    assert (world.step("a-1")["status"], world.step("a-1")["output"]) == ("blocked", "All rules were kept")
    assert [request.step_id for request in world.requests] == ["a-1"]


def test_a_rule_that_needs_approval_stops_the_run_until_a_person_decides() -> None:
    world = World(in_a_row(agent("a", outputVar="Local.A"), agent("b")))
    world.rules["a-1"] = ASKS
    world.start()
    world.work("a-1", output="Moved a table")
    assert world.waiting == [
        {
            "waitFor": "person",
            "stepId": "a-1",
            "kind": "policy",
            "question": "Go on?",
            "context": "Protected paths",
            "answeredBy": "lead",
        }
    ]
    assert world.step("a-1")["status"] == "running"
    assert "Local.A" not in world.state["variables"]
    world.compile()  # The process starts again.
    world.now += timedelta(hours=5)
    world.answer("a-1", APPROVE)
    assert world.asked == [("b-1", "execute")]
    assert world.requests[-1].task == world.state["variables"]["Local.A"] == "Moved a table"
    assert working_time(world.snapshot.values, world.now) == timedelta()
    # It is not checked again when the answer comes.
    assert [request.step_id for request in world.checked] == ["a-1"]


def test_what_a_rule_found_can_be_refused() -> None:
    world = World(in_a_row(agent("a"), agent("b")))
    world.rules["a-1"] = ASKS
    world.start()
    world.work("a-1")
    world.answer("a-1", REJECT)
    world.assert_failed('What the rules found in "A" was not approved: Too risky')
    assert world.step("a-1")["status"] == "blocked"


def test_a_plan_and_a_rule_are_two_questions_of_one_step() -> None:
    world = World(in_a_row(agent("a", requirePlanApproval=True)))
    world.rules["a-1"] = ASKS
    world.start()
    world.fix("a-1")
    assert [item["kind"] for item in world.waiting] == ["policy"]
    world.answer("a-1", APPROVE)
    world.assert_completed()


def test_rules_that_cannot_be_checked_stop_the_run() -> None:
    class Broken(World):
        async def check_policies(self, request: PolicyRequest) -> PolicyVerdict:
            raise RuntimeError("secret detail")

    world = Broken(in_a_row(agent("a"))).start()
    world.work("a-1")
    world.assert_failed('The rules for "A" could not be checked, so the run stopped.')
    world = Broken(in_a_row(put("a"))).start()
    world.assert_failed("The rules for this run could not be checked, so the run stopped.")


def test_the_end_of_a_run_can_be_blocked_or_need_approval() -> None:
    world = World(in_a_row(agent("a")))
    world.rules[None] = PolicyVerdict(blocked="The tests are not green.")
    world.start()
    world.work("a-1")
    world.assert_failed("The tests are not green.")

    world = World(in_a_row(agent("a")))
    world.rules[None] = ASKS
    world.start()
    world.work("a-1")
    assert world.asked == [("run-end", "policy")]
    world.answer("run-end", APPROVE)
    world.assert_completed()

    world = World(in_a_row(agent("a")))
    world.rules[None] = ASKS
    world.start()
    world.work("a-1")
    world.answer("run-end", REJECT)
    world.assert_failed("What the rules found in this run was not approved: Too risky")


def test_no_branch_ends_a_run_around_the_last_check() -> None:
    """Two ends, of which one is reached long before the other, and a join that starts at the same time."""
    spec = workflow(
        [put("quick"), agent("slow"), put("x"), put("y"), put("j"), agent("last"), node("done2", "end")],
        "start quick done",
        "start slow done2",
        "start x j last done",
        "start y j",
    )
    world = World(spec)
    world.rules[None] = PolicyVerdict(blocked="Not like this.")
    world.start()
    assert (world.checked, world.state["failure"]) == ([], None)
    world.work("slow-1")
    assert [request.step_id for request in world.checked] == ["slow-1"]
    world.work("last-1")
    assert [request.step_id for request in world.checked] == ["slow-1", "last-1", None]
    world.assert_failed("Not like this.")


# Tries of a benchmark


def test_a_run_that_nobody_attends_gets_its_approvals_from_the_platform_and_says_so() -> None:
    ask = node("ask", "approval", question="Ship it?", outputVar="Local.Ship")
    world = World(in_a_row(agent("a", plan=True), ask), unattended=True).start()
    world.answer("a-1", {"plan": "Close the pool"})
    assert world.asked == [("a-1", "execute")]
    assert world.requests[-1].approved_plan == "Close the pool"
    world.work("a-1")
    world.assert_completed()
    for step_id in ("a-1", "ask-1"):
        assert world.step(step_id)["approval"] == BY_PLATFORM
    assert world.state["variables"]["Local.Ship"]["approved"] is True


@pytest.mark.parametrize("step_id", ["a-1", None])
def test_a_rule_that_needs_approval_ends_a_run_that_nobody_attends(step_id: str | None) -> None:
    world = World(in_a_row(agent("a")), unattended=True)
    world.rules[step_id] = ASKS
    world.start()
    world.work("a-1")
    world.assert_failed(f"Go on?\nProtected paths\n{NOBODY}")


def test_a_rule_that_blocks_holds_when_nobody_attends() -> None:
    world = World(in_a_row(agent("a")), unattended=True)
    world.rules["a-1"] = PolicyVerdict(blocked="Stopped by a rule.")
    world.start()
    world.work("a-1")
    world.assert_failed("Stopped by a rule.")


# A run that waits until its environment is ready


def test_a_run_that_waits_for_its_environment_starts_no_step_and_uses_no_working_time() -> None:
    world = World(in_a_row(agent("a"), timeoutMs=60_000), waits_for_environment=True).start()
    assert [item["waitFor"] for item in world.waiting] == ["environment"]
    assert (world.steps, world.requests) == ([], [])

    world.compile()  # The orchestrator started again meanwhile.
    world.now += timedelta(hours=5)
    world.answer("/environment", {"ready": True})
    assert world.asked == [("a-1", "execute")]
    world.work("a-1")
    world.assert_completed()


def test_a_run_ends_when_nobody_can_make_its_environment_ready() -> None:
    world = World(in_a_row(agent("a")), waits_for_environment=True).start()
    world.answer("/environment", {"ready": False, "reason": "No database"})
    world.assert_failed("No database")
    assert world.requests == []


def test_without_the_setting_the_graph_is_the_same_as_before() -> None:
    graph = World(in_a_row(agent("a"))).graph
    assert not any("environment" in name for name in graph.get_graph().nodes)


def test_a_step_gets_its_own_settings() -> None:
    step = agent("b", prompt="Check {{ a.output }} of {{ input }}", tools=["read"], model="m", maxTurns=3)
    world = World(in_a_row(agent("a"), step, agent("c"))).start()
    world.work("a-1", output="a change")
    world.work("b-1", output="Fine")
    first, second, third = world.requests
    assert (first.tools, first.model, first.max_turns, first.goes_on) == (None, None, None, False)
    assert (second.tools, second.model, second.max_turns) == (("read",), "m", 3)
    assert second.task.startswith("Check") and "a change" in second.task and second.task.endswith("of Fix the login")
    assert third.task == "Fine"


def going_on(**data: Any) -> WorkflowSpec:
    """A step that may fail, and then a way for each outcome."""
    return workflow(
        [
            agent("a", onError="continue", outputVar="Local.A", **data),
            when("failed", '=System.Steps.a.status = "failed" And Local.A = ""'),
            otherwise("fine"),
            agent("repair", prompt="{{ a.status }}: {{ a.error }}"),
            agent("next"),
        ],
        "start a failed repair next done",
        "a fine done",
    )


@pytest.mark.parametrize("plan", [False, True])
def test_after_an_error_a_run_can_go_on_and_everybody_sees_it(plan: bool) -> None:
    world = World(going_on(requirePlanApproval=plan)).start()
    world.answer("a-1", {"error": "No disk", "tokensIn": 2, "tokensOut": 1})
    step = world.step("a-1")
    assert (step["status"], step["error"], step["output"], step["tokensIn"]) == ("failed", "No disk", None, 2)
    assert world.state["tokens"] == 3
    assert world.asked == [("repair-1", "execute")]
    task = world.requests[-1].task
    assert task.startswith("failed:") and "No disk" in task
    assert task.endswith('The step "A" before this one failed, and the workflow goes on: No disk')
    world.work("repair-1")
    # The one after that is not told any more.
    assert world.requests[-1].task == "Done"
    world.work("next-1")
    world.assert_completed()


def test_a_step_that_did_not_fail_goes_the_other_way() -> None:
    world = World(going_on()).start()
    world.work("a-1")
    world.assert_completed()


def test_what_a_failed_step_changed_is_checked_before_the_run_goes_on() -> None:
    world = World(going_on())
    world.rules = {"a-1": PolicyVerdict(blocked="A secret")}
    world.start().answer("a-1", {"error": "No disk"})
    world.assert_failed("A secret")
    assert world.requests[0].goes_on

    asked = World(going_on())
    asked.rules = {"a-1": PolicyVerdict(question="Fine?", context="a.ts")}
    asked.start().answer("a-1", {"error": "No disk"})
    asked.answer("a-1", APPROVE)
    assert asked.step("a-1")["status"] == "failed"
    assert asked.asked == [("repair-1", "execute")]


def test_a_gate_after_a_failed_step_judges_the_failure_and_not_older_work() -> None:
    spec = in_a_row(agent("a"), agent("b", onError="continue"), node("check", "gate"))
    world = World(spec, [True]).start()
    world.work("a-1")
    world.answer("b-1", {"error": "No disk"})
    assert world.gates[0].output == 'The step "B" failed: No disk'


def test_a_rejected_plan_ends_the_run_also_when_errors_do_not() -> None:
    world = World(going_on(requirePlanApproval=True)).start()
    world.answer("a-1", {"plan": "Delete all"})
    world.answer("a-1", REJECT)
    world.assert_failed('The plan for "A" was rejected: Too risky')
