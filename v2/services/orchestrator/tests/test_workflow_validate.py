import pytest
from workflow_specs import DONE, START, agent, in_a_row, node, otherwise, put, when, workflow

from app.workflows.graph import Graph
from app.workflows.spec import WorkflowSpec
from app.workflows.validate import validate_workflow

AGENTS = {"planner", "implementer", "tester", "reviewer", "pr-author"}


def found(spec: WorkflowSpec) -> list[tuple[str, str | None]]:
    return [(problem.code, problem.node_id) for problem in validate_workflow(spec, AGENTS)]


# The shapes of the two templates in apps/api/src/db/catalog.ts.
STORY_DELIVERY = in_a_row(
    agent("plan"),
    node("approve-plan", "approval", question="Does the plan cover every acceptance criterion?"),
    agent("implement", agentSlug="implementer"),
    agent("test", agentSlug="tester"),
    node("quality-gate", "gate", sdlcStep="implement"),
    agent("review", agentSlug="reviewer"),
    agent("pr-description", agentSlug="pr-author"),
    node("approve-merge", "approval", question="Ready to merge?"),
)
QUICK_FIX = in_a_row(agent("implement", plan=True, agentSlug="implementer"), agent("review", agentSlug="reviewer"))
FIX_LOOP = workflow(
    [
        agent("build"),
        node("check", "gate", outputVar="Local.Gate"),
        when("failed", "Not(Local.Gate.pass)"),
        otherwise("passed"),
        node("again", "goto", targetId="build"),
    ],
    "start build check failed again",
    "check passed done",
)


@pytest.mark.parametrize("spec", [STORY_DELIVERY, QUICK_FIX, FIX_LOOP], ids=["story delivery", "quick fix", "fix loop"])
def test_workflows_that_can_run(spec: WorkflowSpec) -> None:
    assert found(spec) == []


@pytest.mark.parametrize(
    ("spec", "problem"),
    [
        (workflow([put("a"), put("a")], "start a done"), ("duplicate_id", "a")),
        (in_a_row(put("a" * 191)), ("id_too_long", "a" * 191)),
        (workflow([START, node("second", "trigger")], "start done", "second done"), ("trigger_count", None)),
        (workflow([node("start", "end")], "", ""), ("trigger_count", None)),
        (workflow([put("a"), put("done")], "start a done a"), ("no_end", None)),
        (workflow([], "start done", "start gone"), ("dangling_edge", "start")),
        (workflow([], "start done", "gone done"), ("dangling_edge", None)),
        (workflow([], "start done", "start done"), ("bad_edge", "start")),
        (workflow([put("a")], "start a a done"), ("bad_edge", "a")),
        (workflow([put("a")], "start a start", "a done"), ("bad_edge", "a")),
        (workflow([put("a")], "start done a done"), ("bad_edge", "done")),
        (
            workflow([put("a"), node("back", "goto", targetId="a")], "start a back done", "a done"),
            ("bad_edge", "back"),
        ),
        (workflow([node("back", "goto", targetId="gone")], "start back", "start done"), ("bad_goto", "back")),
        (workflow([node("back", "goto", targetId="start")], "start back", "start done"), ("bad_goto", "back")),
        (workflow([node("back", "goto", targetId="back")], "start back", "start done"), ("bad_goto", "back")),
        (workflow([put("a")], "start a", "start done"), ("dead_end", "a")),
        (workflow([put("a")], "start done", "a done"), ("unreachable", "a")),
        (in_a_row(when("if", "Local.A ==")), ("bad_condition", "if")),
        (in_a_row(when("if")), ("bad_condition", "if")),
        (
            workflow([when("if", "x"), when("else", "x", "ELSE")], "start if done", "start else done"),
            ("bad_condition", "else"),
        ),
        (workflow([when("a", "x"), when("b", "y")], "start a done", "start b done"), ("bad_condition", "start")),
        (in_a_row(when("elif", "x", "ELSE_IF")), ("bad_condition", "start")),
        (in_a_row(otherwise("else")), ("bad_condition", "start")),
        (
            workflow(
                [when("if", "x"), otherwise("a"), otherwise("b")], "start if done", "start a done", "start b done"
            ),
            ("bad_condition", "start"),
        ),
        (in_a_row(put("a", variable="My result")), ("bad_variable", "a")),
        (in_a_row(agent("a", outputVar="1st")), ("bad_variable", "a")),
        (in_a_row(put("a", value="=Local.A + 1")), ("bad_value", "a")),
        (in_a_row(agent("a", agentSlug=None)), ("missing_agent", "a")),
        (in_a_row(agent("a", agentSlug="ghost")), ("unknown_agent", "a")),
    ],
    ids=lambda value: value[0] if isinstance(value, tuple) else "",
)
def test_problems(spec: WorkflowSpec, problem: tuple[str, str | None]) -> None:
    assert problem in found(spec)


def test_no_end_can_be_reached() -> None:
    spec = workflow([put("a"), node("back", "goto", targetId="a"), put("b")], "start a back", "b done")
    assert ("no_end", None) in found(spec)


def test_conditions_that_only_lead_to_each_other() -> None:
    spec = workflow([when("a", "x"), when("b", "y"), otherwise("c")], "start a b a", "start c done")
    assert ("condition_loop", None) in found(spec)


def test_every_problem_is_reported_at_once_with_a_message() -> None:
    spec = in_a_row(agent("a", agentSlug=None), when("if", "(x"), agent("b", agentSlug="ghost"))
    problems = validate_workflow(spec, AGENTS)
    assert [problem.message for problem in problems] == [
        '"A" has no agent.',
        'The predicate of "If" cannot be read: a closing parenthesis is missing.',
        '"B" uses the agent "ghost", which this project does not have.',
    ]


@pytest.mark.parametrize(
    ("spec", "joins"),
    [
        (workflow([put("a"), put("b"), put("j")], "start a j done", "start b j"), {"j"}),
        # Only one of the two is followed.
        (workflow([when("a", "x"), otherwise("b"), put("j")], "start a j done", "start b j"), set()),
        (workflow([put("a"), when("c", "x"), put("j")], "start a j done", "start c j"), {"j"}),
        # Several ways in, but from the same side of the fork.
        (
            workflow(
                [put("a"), node("back", "goto", targetId="a"), put("b")], "start a back", "a done", "start b done"
            ),
            set(),
        ),
        (FIX_LOOP, set()),
        # Both sides go back to the fork.
        (
            workflow(
                [put("f"), node("a", "goto", targetId="f"), node("b", "goto", targetId="f")],
                "start f a",
                "f b",
                "f done",
            ),
            {"f"},
        ),
        (workflow([DONE], "start done"), set()),
    ],
)
def test_where_parallel_branches_meet(spec: WorkflowSpec, joins: set[str]) -> None:
    assert Graph(spec).joins() == joins


def problems(spec: WorkflowSpec, **tools: list[str]) -> list[str]:
    return [problem.message for problem in validate_workflow(spec, AGENTS, tools)]


def test_a_step_can_leave_out_tools_and_cannot_add_any() -> None:
    spec = in_a_row(agent("a", tools=["read_files"]), agent("b", tools=[]), agent("c"))
    assert problems(spec, planner=["read_files", "edit_files"]) == []
    assert problems(spec, planner=["edit_files"]) == ['"A" names tools that its agent does not have: read_files.']
    # Of an agent that the project does not have, nothing more is said.
    assert found(in_a_row(agent("a", agentSlug="gone", tools=["x"]))) == [("unknown_agent", "a")]


@pytest.mark.parametrize(
    ("reference", "message"),
    [
        ("input", None),
        ("a.output", None),
        ("ask.output", None),
        ("gone.output", 'names the step "gone", which does not exist'),
        ("c.output", 'names the step "c", which does not come before this one'),
        ("b.output", 'names the step "b", which does not come before this one'),
        ("x.output", 'names the step "x", which has no result'),
        ("start.status", 'names the step "start", which has no result'),
        ("a", "is not a value"),
        ("a.tools", "is not a value"),
    ],
)
def test_the_references_of_a_prompt(reference: str, message: str | None) -> None:
    prompt = f"Do {{{{ {reference} }}}}"
    spec = in_a_row(agent("a"), node("ask", "approval", question="?"), put("x"), agent("b", prompt=prompt), agent("c"))
    said = problems(spec)
    assert len(said) == (message is not None)
    if message:
        assert said[0].startswith(f'In the prompt of "B", {{{{ {reference} }}}} {message}')


def test_in_a_loop_a_step_comes_before_itself_and_a_branch_does_not_come_before_the_other() -> None:
    loop = workflow(
        [
            agent("build", prompt="{{ build.output }} {{ check.output }}"),
            node("check", "gate", outputVar="Local.Gate"),
            when("failed", "Not(Local.Gate.pass)"),
            otherwise("passed"),
            node("again", "goto", targetId="build"),
        ],
        "start build check failed again",
        "check passed done",
    )
    assert found(loop) == []
    fork = workflow([agent("a"), agent("b", prompt="{{ a.output }}")], "start a done", "start b done")
    assert found(fork) == [("bad_prompt", "b")]
