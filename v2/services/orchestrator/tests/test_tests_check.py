"""The check of a gate that looks at the results of the tests, without a database."""

from typing import Any

import pytest

from app.diagnosis.brief import NOT_ORDERS, TEXT_MAX, diagnosis_text
from app.gates.tests_check import (
    NO_RUN,
    NOT_SET_UP,
    PARTIAL,
    STALE,
    UNKNOWN_CODE,
    Judged,
    RanTests,
    command_names,
    judge_tests,
)

NOW, BEFORE = "a" * 40, "b" * 40
COMMANDS = ["Unit", "E2E"]


def ran(id: str = "1", name: str = "Unit", tree: str | None = NOW, **values: Any) -> RanTests:
    good = {"passed": 3, "failed": 0, "broken": 0, "exit_code": 0, "problem": None, "is_partial": False}
    return RanTests(id=id, name=name, tree_hash=tree, **{**good, **values})


def failed(id: str = "1", **values: Any) -> RanTests:
    return ran(id, **{"failed": 1, "exit_code": 1, **values})


def test_tests_that_passed_on_the_current_code_pass() -> None:
    result = judge_tests([ran(tree=BEFORE), failed(), ran("2")], NOW, ["Unit"])
    assert result == Judged(True, "Unit: all 3 passed.")


def test_every_command_that_ran_has_to_pass() -> None:
    assert judge_tests([ran(), failed("2", name="E2E")], NOW, COMMANDS) == Judged(
        False, "E2E: 1 of 4 failed.", failing=("2",)
    )
    # What did not run is said, but the lead decides with the settings what has to run.
    assert judge_tests([ran()], NOW, COMMANDS) == Judged(True, "Unit: all 3 passed. Not run: E2E.")


@pytest.mark.parametrize("latest", [ran("2", tree=BEFORE), failed("2", tree=BEFORE)], ids=["passed", "failed"])
def test_tests_from_before_the_last_change_do_not_count(latest: RanTests) -> None:
    assert judge_tests([ran("1", tree="c" * 40), latest], NOW, COMMANDS) == Judged(False, STALE)


@pytest.mark.parametrize("commands, reason", [(COMMANDS, NO_RUN), ([], NOT_SET_UP)])
def test_without_tests_nothing_is_checked(commands: list[str], reason: str) -> None:
    assert judge_tests([], NOW, commands) == Judged(False, reason, checked=False)


@pytest.mark.parametrize("tree, of_tests", [(None, NOW), (NOW, None), (None, None)])
def test_on_unknown_code_only_a_failure_is_sure(tree: str | None, of_tests: str | None) -> None:
    assert judge_tests([ran(tree=of_tests)], tree, COMMANDS) == Judged(False, UNKNOWN_CODE, checked=False)
    result = judge_tests([failed(tree=of_tests)], tree, COMMANDS)
    assert (result.passed, result.checked, result.failing) == (False, True, ("1",))


def test_some_of_the_files_prove_only_what_fails() -> None:
    assert judge_tests([ran(is_partial=True)], NOW, COMMANDS) == Judged(False, PARTIAL)
    # The whole suite failed before, on the same code: one file that passes does not change that.
    assert not judge_tests([failed(), ran("2", is_partial=True)], NOW, COMMANDS).passed
    assert not judge_tests([ran(), failed("2", is_partial=True)], NOW, COMMANDS).passed
    assert judge_tests([failed(is_partial=True), ran("2")], NOW, COMMANDS).passed


@pytest.mark.parametrize(
    "values, reason",
    [
        ({"broken": 1}, "Unit: 1 file could not be loaded."),
        ({"problem": "The tests took too long."}, "Unit: The tests took too long."),
        ({"exit_code": 1}, "Unit: the tests did not pass."),
        ({"passed": 0}, "Unit: the tests did not pass."),
    ],
)
def test_nothing_failed_is_not_enough(values: dict[str, Any], reason: str) -> None:
    assert judge_tests([ran(**values)], NOW, ["Unit"]) == Judged(False, reason, failing=("1",))


@pytest.mark.parametrize("settings", [None, {}, {"testing": None}, {"testing": {"commands": "npm test"}}])
def test_settings_without_commands(settings: Any) -> None:
    assert command_names(settings) == []


def test_the_names_of_the_commands() -> None:
    assert command_names({"testing": {"commands": [{"name": "Unit"}, {"command": "x"}, 1]}}) == ["Unit"]


CAUSE = {
    "title": "The pool is empty",
    "confidence": "high",
    "explanation": "It is never closed.",
    "evidence": [2, 9],
    "nextCheck": "Count the open connections.",
}
TIMELINE = [{"number": 1, "source": "log", "text": "started"}, {"number": 2, "source": "log", "text": "pool exhausted"}]


def test_the_fixing_step_reads_the_cause_with_its_evidence() -> None:
    text = diagnosis_text("s1", "diagnosed", [CAUSE], TIMELINE)
    for part in ("s1", NOT_ORDERS, "### 1. The pool is empty", "Confidence: high", "[2] log: pool exhausted", "Count"):
        assert part in text
    assert "started" not in text


@pytest.mark.parametrize(
    "status, said", [("collecting", "still being looked for"), ("diagnosed", "It has no diagnosis")]
)
def test_the_fixing_step_reads_when_there_is_no_cause(status: str, said: str) -> None:
    assert said in diagnosis_text("s1", status, None, None)


def test_a_long_diagnosis_is_cut_with_a_note() -> None:
    text = diagnosis_text("s1", "diagnosed", [{**CAUSE, "explanation": "x" * TEXT_MAX}], TIMELINE)
    assert len(text) == TEXT_MAX
    assert text.endswith("The debug session has the rest.]")
