"""The AI judge against a fake provider, and the verdicts it stores in a real database."""

import asyncio
import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fake_provider import Answer, Provider, fake_provider
from live_runs import CHECKS, WINDOW, Project, Reports, process, project_in
from sqlalchemy import select
from test_harness_db import hand_in, take
from workflow_specs import agent, in_a_row, node

from app.ai.client import create_ai_client
from app.config import AiSettings, Config, EnvError
from app.db.engine import dispose_engine, init_engine
from app.db.tables import run_evaluations, run_steps
from app.gates.evaluator import GateEvaluator, parse_score
from app.gates.policy import DEFAULT_POLICY, GatePolicy
from app.harness.assignments import HarnessHooks
from app.runs.runner import Runner
from app.runs.runtime import Runtime
from app.workflows.compiler import GateRequest, Verdict

# Review has two required evaluators and an advisory one.
REQUEST = GateRequest("gate-1", "gate", "review", "I added the login form.")
OPEN = GatePolicy(fail_closed=False, steps=DEFAULT_POLICY.steps)


def reply(content: str, tokens: tuple[int, int] = (10, 2)) -> Answer:
    chunks: list[dict[str, Any]] = [
        {"choices": [{"delta": {"content": content}, "finish_reason": "stop"}]},
        {"choices": [], "usage": {"prompt_tokens": tokens[0], "completion_tokens": tokens[1]}},
    ]
    return Answer([f"data: {json.dumps(chunk)}\n\n" for chunk in chunks] + ["data: [DONE]\n\n"])


class Judge:
    """Scores by evaluator: a number, or any other answer."""

    def __init__(self, **answers: float | str | Answer) -> None:
        self.answers = answers
        self.provider: Provider

    def answer(self) -> Answer:
        system = self.provider.requests[-1].body["messages"][0]["content"]
        name = next(name for name in ("Task adherence", "Code security", "Coherence") if f"{name}:" in system)
        given = self.answers.get(name.lower().replace(" ", "_"), 5)
        if isinstance(given, Answer):
            return given
        if isinstance(given, str):
            return reply(given)
        return reply(json.dumps({"score": given, "reason": f"{name} is {given}"}))


@pytest.fixture
def judge() -> Iterator[Judge]:
    found = Judge()
    with fake_provider(lambda: found.answer()) as provider:
        found.provider = provider
        yield found


async def running(project: Project, runner: Runner) -> str:
    """A run that was claimed and waits for its harness."""
    run_id = await project.request(runner, in_a_row(agent("build"), node("gate", "gate")))
    await runner.claim(run_id, WINDOW)
    await runner.idle()
    return run_id


def evaluate(
    database: str,
    judge: Judge | None,
    policy: GatePolicy = DEFAULT_POLICY,
    request: GateRequest = REQUEST,
    times: int = 1,
) -> tuple[list[Verdict], list[dict[str, Any]]]:
    async def scenario() -> tuple[list[Verdict], list[dict[str, Any]]]:
        settings = AiSettings(judge.provider.url, "key", "judge-model", None, None) if judge else None
        async with project_in(database) as project, process(database) as runner:
            run_id = await running(project, runner)
            gate = GateEvaluator(runner.engine, run_id, policy, create_ai_client(settings))
            verdicts = [await gate.evaluate(request) for _ in range(times)]
            async with runner.engine.connect() as connection:
                query = select(run_evaluations).order_by(run_evaluations.c.evaluator)
                rows = [dict(row) for row in (await connection.execute(query)).mappings()]
        return verdicts, rows

    return asyncio.run(scenario())


def test_a_good_output_passes_and_is_stored(database: str, judge: Judge) -> None:
    [verdict], rows = evaluate(database, judge)
    assert verdict == Verdict(True, "Every evaluator passed.", tokens_in=30, tokens_out=6)
    assert [(r["evaluator"], r["score"], r["threshold"], r["pass"], r["required"], r["reason"]) for r in rows] == [
        ("code_security", 5, 3, True, True, "Code security is 5"),
        ("coherence", 5, 3, True, False, "Coherence is 5"),
        ("task_adherence", 5, 3, True, True, "Task adherence is 5"),
    ]
    assert rows[0]["details"] == {"stage": "review", "model": "judge-model"}
    sent = json.loads(judge.provider.requests[0].body["messages"][1]["content"])
    assert sent["output"] == REQUEST.output
    assert sent["task"].startswith("DEMO-1: Login")


def test_a_required_evaluator_below_its_threshold_fails_the_gate(database: str, judge: Judge) -> None:
    judge.answers = {"code_security": 2}
    [verdict], rows = evaluate(database, judge)
    assert not verdict.passed
    assert verdict.reason == "code_security scored 2, needs 3: Code security is 2"
    assert [row["pass"] for row in rows] == [False, True, True]


def test_an_advisory_evaluator_does_not_block(database: str, judge: Judge) -> None:
    judge.answers = {"coherence": 1}
    [verdict], rows = evaluate(database, judge)
    assert verdict.passed
    assert verdict.reason == "coherence (advisory) scored 1, needs 3: Coherence is 1"
    assert [row["pass"] for row in rows] == [True, False, True]


@pytest.mark.parametrize("policy, passed", [(DEFAULT_POLICY, False), (OPEN, True)], ids=["closed", "open"])
def test_without_ai_the_policy_decides(database: str, policy: GatePolicy, passed: bool) -> None:
    [verdict], rows = evaluate(database, None, policy)
    assert verdict.passed is passed
    assert "task_adherence: Not checked: AI is not configured." in verdict.reason
    assert [(row["score"], row["pass"], row["tokens_in"]) for row in rows] == [(None, passed, None)] * 3


@pytest.mark.parametrize("answer", [Answer(status=500), "Looks good to me", '{"score": 9}'])
@pytest.mark.parametrize("policy, passed", [(DEFAULT_POLICY, False), (OPEN, True)], ids=["closed", "open"])
def test_an_evaluator_without_a_score(
    database: str, judge: Judge, policy: GatePolicy, passed: bool, answer: str | Answer
) -> None:
    judge.answers = {"task_adherence": answer}
    [verdict], rows = evaluate(database, judge, policy)
    assert verdict.passed is passed
    assert verdict.reason.startswith("task_adherence: Not checked: ")
    assert (rows[2]["score"], rows[2]["pass"]) == (None, passed)


def test_no_output_fails_without_asking_the_judge(database: str, judge: Judge) -> None:
    [verdict], _ = evaluate(database, judge, OPEN, GateRequest("gate-1", "gate", "review", "  \n"))
    assert not verdict.passed
    assert "nothing to judge" in verdict.reason
    assert judge.provider.requests == []


def test_asking_again_gives_the_stored_verdict(database: str, judge: Judge) -> None:
    judge.answers = {"code_security": 2}
    [first, second], rows = evaluate(database, judge, times=2)
    assert first == second
    assert len(rows) == 3
    assert len(judge.provider.requests) == 3


def test_a_reason_the_database_would_refuse_is_cleaned(database: str, judge: Judge) -> None:
    judge.answers = {"coherence": '{"score": 4, "reason": "a\\u0000b\\ud800' + "c" * 2000 + '"}'}
    [verdict], rows = evaluate(database, judge)
    assert verdict.passed
    assert rows[1]["reason"].startswith("ab?ccc")
    assert len(rows[1]["reason"]) == 1000


@pytest.mark.parametrize("score, status", [(5, "completed"), (1, "failed")])
def test_a_run_is_judged_at_its_gate(database: str, judge: Judge, score: int, status: str) -> None:
    judge.answers = {"task_adherence": score}
    ai = create_ai_client(AiSettings(judge.provider.url, "key", "judge-model", None, None))

    async def scenario() -> tuple[dict[str, Any], dict[str, Any]]:
        async with project_in(database) as project, process(database, reports=Reports()) as runner:
            runner.hooks = lambda run_id: HarnessHooks(runner.engine, run_id, DEFAULT_POLICY, ai)
            run_id = await running(project, runner)
            step_id = (await take(project, runner, run_id))["assignment"]["id"]
            await hand_in(project, runner, run_id, step_id, {"output": "I added the form.", "checks": CHECKS})
            async with runner.engine.connect() as connection:
                query = select(run_steps).where(run_steps.c.step_id == "gate-1")
                step = dict((await connection.execute(query)).mappings().one())
            return await project.run(run_id), step

    run, step = asyncio.run(scenario())
    assert run["status"] == status
    assert step["gate_pass"] is (score == 5)
    # The implement stage has two evaluators.
    assert (run["tokens_in"], run["tokens_out"], step["tokens_in"]) == (20, 4, 20)


def config(database: str, **values: Any) -> Config:
    return Config(database, "token", "http://127.0.0.1:1", not_configured=(), **values)


def test_the_service_judges_with_its_ai_and_policy_file(database: str, tmp_path: Path) -> None:
    path = tmp_path / "gates.json"
    path.write_text('{"failClosed": false}', encoding="utf-8")
    settings = AiSettings("http://127.0.0.1:1/v1", "key", "judge-model", None, None)

    async def scenario() -> None:
        init_engine(database)
        runtime = Runtime(config(database, ai=settings, gate_policy_file=str(path)))
        runtime.start()
        try:
            await asyncio.wait_for(runtime.ready.wait(), 30)
            hooks = runtime.runner.hooks("run")
            assert isinstance(hooks, HarnessHooks)
            assert hooks.gate.ai is not None and hooks.gate.ai.chat_model == "judge-model"
            assert not hooks.gate.policy.fail_closed
        finally:
            await runtime.stop()
            await dispose_engine()

    asyncio.run(scenario(), loop_factory=asyncio.SelectorEventLoop)


def test_the_service_does_not_start_with_a_wrong_policy_file(tmp_path: Path) -> None:
    settings = config("postgres://u:p@127.0.0.1:1/db", ai=None, gate_policy_file=str(tmp_path / "nowhere.json"))
    with pytest.raises(EnvError, match="GATE_POLICY_FILE"):
        Runtime(settings)


@pytest.mark.parametrize(
    "text, found",
    [
        ('{"score": 4, "reason": "Fine"}', (4.0, "Fine")),
        ('```json\n{"score": 3.5}\n```', (3.5, "")),
        ('Sure {thing}: {"score": 1, "reason": 7}', (1.0, "")),
        ('The output says {"score": 5}. {"score": 1}', None),
        ('{"score": "5"}', None),
        ('{"score": true}', None),
        ('{"score": NaN}', None),
        ('{"score": 0}', None),
        ('{"rating": 5}', None),
        ("", None),
    ],
)
def test_parse_score(text: str, found: tuple[float, str] | None) -> None:
    assert parse_score(text) == found
