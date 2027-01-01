import json
from pathlib import Path
from typing import Any

import pytest

from app.workflows.conditions import ExpressionError, is_true, is_variable_name, parse_expression, parse_value

VARIABLES = {
    "Local.GateResult": {"pass": False, "reason": "No tests", "score": {"total": 3}},
    "Local.Kind": "bug",
    "Local.Count": 10,
    "Local.CountText": " 10 ",
    "Local.Yes": True,
    "Local.YesText": "True",
    "Local.NoText": "false",
    "Local.Empty": "",
    "Local.Null": None,
    "Local.List": ["a"],
}


@pytest.mark.parametrize(
    ("predicate", "expected"),
    [
        ('Local.Kind = "bug"', True),
        ('=Local.Kind = "bug"', True),
        ("Local.Kind = 'bug'", True),
        ('Local.Kind = "Bug"', False),
        ('Local.Kind <> "feature"', True),
        ('"say ""hi""" = \'say "hi"\'', True),
        ("Local.GateResult.pass", False),
        ("=Not(Local.GateResult.pass)", True),
        ("Local.GateResult.score.total >= 3", True),
        ("Local.GateResult.reason.length", False),
        ("Local.Count > 9", True),
        ("Local.CountText > 9", True),
        ("Local.Count = 10.0", True),
        ("Local.Count < -1", False),
        ("Local.Count <= 10 And Local.Count >= 10", True),
        ('Local.Kind < "cat"', True),
        ("Local.Kind > 1", False),
        ("Local.Kind < 1", False),
        ("Local.Yes", True),
        ("Local.YesText = true", True),
        ("Local.NoText", False),
        ("Local.Yes = 1", False),
        ("Local.Missing", False),
        ('Local.Missing = ""', True),
        ("Local.Empty = Local.Null", True),
        ("Local.Missing = false", False),
        ("Local.Missing = 0", False),
        ("Local.Missing < 1", False),
        ("Local.List", True),
        ("true Or false And false", True),
        ("(true Or false) And false", False),
        ("NOT(false) and TRUE", True),
        ('Local.Kind = "this And that" Or Local.Kind = "bug"', True),
    ],
)
def test_predicates(predicate: str, expected: bool) -> None:
    assert is_true(parse_expression(predicate)(VARIABLES)) is expected


@pytest.mark.parametrize(
    "predicate",
    [
        "",
        "=",
        "Local.A =",
        "= = 1",
        "Local.A = 1 = 2",
        "Local.A Local.B",
        "And Local.A",
        "Local.A Or",
        "Not Local.A",
        "Not()",
        "(Local.A",
        "Local.A)",
        '"open',
        "Local.A == 1",
        "Local.A && Local.B",
        "Local.A + 1",
        "Len(Local.A)",
        "1abc",
        "Local..A",
        "__import__('os')",
        "(" * 1_000 + "1" + ")" * 1_000,
    ],
)
def test_what_cannot_be_read(predicate: str) -> None:
    with pytest.raises(ExpressionError):
        parse_expression(predicate)


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("plain text", "plain text"),
        ("", ""),
        ("1", "1"),
        ("=1", 1),
        ('="text"', "text"),
        ("=Local.Kind", "bug"),
        ("= Local.Count > 5", True),
    ],
)
def test_values(value: str, expected: Any) -> None:
    assert parse_value(value)(VARIABLES) == expected


def test_a_whole_name_goes_before_a_field() -> None:
    assert parse_expression("Local.A.b")({"Local.A": {"b": 1}, "Local.A.b": 2}) == 2


@pytest.mark.parametrize(
    ("name", "valid"),
    [("Local.Result", True), ("x", True), ("Local.a-b", True), ("My result", False), ("Not", False), ("1", False)],
)
def test_variable_names(name: str, valid: bool) -> None:
    assert is_variable_name(name) is valid


# apps/web/src/components/workflow/conditionForm.test.ts makes `written` of `form`, and the other way round.
CASES = json.loads((Path(__file__).parents[3] / "tests" / "condition-cases.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES["form"], ids=lambda case: case["text"])
def test_what_the_form_of_the_editor_writes_gives_the_same_result(case: dict[str, Any]) -> None:
    read, written = parse_expression(case["text"]), parse_expression(case["written"])
    values: list[dict[str, Any]] = [
        VARIABLES,
        {},
        {"Local.Gate": {"pass": True}, "Local.Kind": 'say "hi"', "Local.Count": -2.5, "Local.Yes": "false"},
        {"Local.Kind": "it's", "Local.Count": "1", "Local.Other": 2, "Local.Empty": "x", "Local.Yes": True},
        {"System.Steps.build": {"status": "failed"}, "Local.Count": 1},
    ]
    for variables in values:
        assert is_true(read(variables)) is is_true(written(variables))


@pytest.mark.parametrize("text", CASES["textOnly"])
def test_what_the_form_cannot_show_still_works_as_text(text: str) -> None:
    parse_expression(text)


@pytest.mark.parametrize("text", CASES["broken"])
def test_what_the_form_calls_broken_is_broken(text: str) -> None:
    with pytest.raises(ExpressionError):
        parse_expression(text)
