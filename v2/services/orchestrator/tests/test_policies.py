"""What the rules find in a step and at the end of a run, and what that does to the run."""

import json
from pathlib import Path
from time import perf_counter
from typing import Any

import pytest

from app.policies.check import NO_CHECKS, NO_SCAN, NOT_SEEN, Approved, Result, RunEnd, check_end, check_step
from app.policies.gate import NO_STEP, judge
from app.policies.paths import matches_path
from app.policies.rules import DEFAULT_PROJECT_RULES, SECRETS_RULE, Excepted, LayeredRule, for_window, layered
from app.policies.service import verdict_of

CASES = json.loads((Path(__file__).parents[3] / "tests" / "policy-cases.json").read_text())


@pytest.mark.parametrize("case", CASES["paths"], ids=lambda case: f"{case['pattern']} {case['path']}")
def test_a_path_is_matched_as_in_the_extension(case: dict[str, Any]) -> None:
    assert matches_path(case["pattern"], case["path"]) is case["matches"]


def test_many_stars_are_compared_at_once() -> None:
    started = perf_counter()
    assert not matches_path("*a" * 140 + "b", "a" * 900 + "c")
    assert not matches_path("**/" * 90 + "x", "a/" * 400 + "y")
    assert perf_counter() - started < 1


def test_the_rules_from_the_start_are_those_of_the_contracts() -> None:
    assert [SECRETS_RULE] == CASES["platformRules"]
    assert list(DEFAULT_PROJECT_RULES) == CASES["defaultRules"]


def rule(kind: str = "protected_paths", effect: str = "block", id: str = "1", **more: Any) -> dict[str, Any]:
    if kind == "protected_paths":
        more.setdefault("paths", ["db/"])
    return {"id": id, "kind": kind, "effect": effect, **more}


def of(*rules: dict[str, Any], layer: Any = "project") -> list[LayeredRule]:
    return [LayeredRule(layer, 3, item) for item in rules]


def file(path: str, digest: str = "d1", old_path: str | None = None) -> dict[str, Any]:
    return {"path": path, "oldPath": old_path, "digest": digest}


def scan(kind: str, *findings: dict[str, Any], problem: str | None = None, count: int | None = None) -> dict[str, Any]:
    empty = {"path": None, "line": None, "kind": None, "text": None, "fingerprint": None}
    found = [{**empty, **finding} for finding in findings]
    return {"scan": kind, "problem": problem, "findings": found, "count": len(found) if count is None else count}


def checks(*files: dict[str, Any], **more: Any) -> dict[str, Any]:
    empty = {"fileCount": len(files), "scans": [], "actions": [], "commandsSeen": False}
    return {"files": list(files), **empty, **more}


def only(results: list[Result]) -> Result:
    [result] = results
    return result


# Layers


def test_the_rule_about_secrets_is_always_there_and_first() -> None:
    assert [item.rule["kind"] for item in layered(None, None)] == ["secrets", "dependencies", "risky_changes"]
    assert [item.rule for item in layered((4, []), (1, []))] == [SECRETS_RULE]


def test_no_layer_can_take_the_place_of_the_one_before_it() -> None:
    """A person who gives their rule the id of another one changes nothing."""
    theirs = rule(effect="block", id="7")
    mild = [rule(effect="note", id="7"), {**SECRETS_RULE, "effect": "note"}, rule(effect="note", id="8")]
    found = layered((2, [theirs]), (5, mild))
    assert [(item.layer, item.version, item.rule["effect"]) for item in found] == [
        ("platform", 0, "block"),
        ("project", 2, "block"),
        ("person", 5, "note"),
    ]


# Rules


def test_protected_paths_find_a_file_that_changed_or_was_moved_away() -> None:
    changed = checks(file("web/a.ts"), file("db/1.sql"), file("old/2.sql", old_path="db/2.sql"))
    result = only(check_step(of(rule()), changed))
    assert (result.outcome, result.how, result.count, result.effect) == ("found", "detected", 2, "block")
    assert [finding["path"] for finding in result.findings] == ["db/1.sql", "db/2.sql"]
    assert only(check_step(of(rule()), checks(file("web/a.ts")))).outcome == "ok"


def test_protected_paths_are_not_checked_when_files_are_left_out() -> None:
    result = only(check_step(of(rule()), checks(file("web/a.ts"), fileCount=9_000)))
    assert (result.outcome, result.effect) == ("not_checked", "block")


def test_the_size_counts_all_files() -> None:
    size = rule("size", maxFiles=2)
    assert only(check_step(of(size), checks(file("a"), file("b")))).outcome == "ok"
    result = only(check_step(of(size), checks(file("a"), fileCount=6_000)))
    assert (result.outcome, result.findings[0]["text"]) == ("found", "6000 files changed. At most 2 may.")


def test_a_scan_that_did_not_look_at_everything_is_never_ok() -> None:
    [secrets] = layered((1, []), None)
    found = scan("secrets", {"path": "a.ts", "line": 3, "kind": "github-token", "fingerprint": "f1"})
    cases = [
        (checks(scans=[scan("secrets")]), "ok", None),
        (checks(file("a.ts"), scans=[found]), "found", "block"),
        (checks(scans=[scan("secrets", problem="a.ts has too much new text.")]), "not_checked", "block"),
        (checks(), "not_checked", "block"),
        (None, "not_checked", "block"),
    ]
    results = [only(check_step([secrets], given)) for given, _, _ in cases]
    assert [(item.outcome, item.effect) for item in results] == [(outcome, effect) for _, outcome, effect in cases]
    assert [item.reason for item in results[3:]] == [NO_SCAN, NO_CHECKS]
    assert results[1].findings[0]["digest"] == "d1"


def test_only_the_effect_decides_what_happens() -> None:
    noted = only(check_step(of(rule(effect="note")), checks(file("db/1.sql"))))
    assert (noted.outcome, noted.effect) == ("found", None)
    assert only(check_step(of(rule(effect="note")), None)).effect is None


def test_a_rule_that_is_not_known_here_holds() -> None:
    assert only(check_step(of(rule("something_new")), checks())).effect == "block"


# Commands and what was refused


def action(how: str, path: str | None = None, count: int = 1, id: str = "1") -> dict[str, Any]:
    return {"ruleId": id, "how": how, "path": path, "count": count}


def test_what_was_refused_before_it_happened_does_not_stop_the_run() -> None:
    given = checks(actions=[action("prevented", "db/1.sql", 2)], commandsSeen=True)
    prevented, checked = check_step(of(rule()), given)
    assert (prevented.outcome, prevented.how, prevented.count, prevented.effect) == ("found", "prevented", 2, None)
    assert (checked.outcome, checked.how) == ("ok", "detected")


def test_a_command_that_ran_stops_the_run() -> None:
    commands = rule("commands", commands=["git push"])
    ran = only(check_step(of(commands), checks(actions=[action("detected", count=3)], commandsSeen=True)))
    assert (ran.outcome, ran.count, ran.effect) == ("found", 3, "block")
    assert only(check_step(of(commands), checks(commandsSeen=True))).outcome == "ok"


def test_an_agent_that_does_not_tell_its_commands_is_not_stopped_and_never_ok() -> None:
    silent = only(check_step(of(rule("commands", commands=["git push"])), checks()))
    assert (silent.outcome, silent.reason, silent.effect) == ("not_checked", NOT_SEEN, None)


# Exceptions and approvals


def test_an_exception_is_for_one_file_of_one_rule() -> None:
    given = checks(file("db/1.sql"), file("db/2.sql"))
    one = Excepted("e1", "1", "protected_paths", "db/1.sql", None)
    result = only(check_step(of(rule()), given, [one, Excepted("e2", "2", "protected_paths", "db/2.sql", None)]))
    assert (result.outcome, result.count) == ("found", 1)
    assert [(item["path"], item["exceptionId"]) for item in result.findings] == [("db/2.sql", None), ("db/1.sql", "e1")]
    every = only(check_step(of(rule()), given, [one, Excepted("e2", "1", "protected_paths", "db/2.sql", None)]))
    assert (every.outcome, every.count, len(every.findings)) == ("ok", 0, 2)


def test_an_exception_for_a_secret_is_for_that_secret() -> None:
    [secrets] = layered((1, []), None)
    found = [{"path": "a.ts", "fingerprint": name} for name in ("f1", "f2")]
    excepted = [Excepted("e1", SECRETS_RULE["id"], "secrets", "a.ts", "f1")]
    result = only(check_step([secrets], checks(file("a.ts"), scans=[scan("secrets", *found)]), excepted))
    assert (result.outcome, result.count, result.effect) == ("found", 1, "block")


def test_the_window_gets_the_rules_with_their_exceptions() -> None:
    protects = rule(id="1")
    excepted = [Excepted("e1", "1", "protected_paths", "db/1.sql", None)]
    assert for_window(layered((1, [protects]), (1, [rule(id="2")])), excepted) == [
        {"layer": "project", "rule": protects, "exceptions": ["db/1.sql"]},
        {"layer": "person", "rule": rule(id="2")},
    ]


def approve(result: Result) -> Approved:
    return Approved(result.layered.rule["id"], "ada", result.findings, result.count)


def test_an_approval_holds_until_a_file_changes_again() -> None:
    asks = of(rule(effect="approval"))
    first = only(check_step(asks, checks(file("db/1.sql"))))
    assert first.effect == "approval"
    again = only(check_step(asks, checks(file("db/1.sql"), file("web/a.ts")), approved=[approve(first)]))
    assert (again.outcome, again.effect, again.approved_by) == ("found", None, "ada")
    for later in (checks(file("db/1.sql", "d2")), checks(file("db/1.sql"), file("db/2.sql"))):
        assert only(check_step(asks, later, approved=[approve(first)])).effect == "approval"
    other = of(rule(effect="approval", id="2"))
    assert only(check_step(other, checks(file("db/1.sql")), approved=[approve(first)])).effect == "approval"


def test_an_approval_of_the_size_holds_for_as_many_files() -> None:
    asks = of(rule("size", "approval", maxFiles=2))
    first = only(check_step(asks, checks(fileCount=5)))
    assert only(check_step(asks, checks(fileCount=4), approved=[approve(first)])).effect is None
    assert only(check_step(asks, checks(fileCount=6), approved=[approve(first)])).effect == "approval"


def test_nothing_that_blocks_can_be_approved_away() -> None:
    first = only(check_step(of(rule(effect="approval")), checks(file("db/1.sql"))))
    blocks = only(check_step(of(rule(effect="block")), checks(file("db/1.sql")), approved=[approve(first)]))
    assert blocks.effect == "block"


# The end of a run


def test_the_end_needs_what_the_rules_require() -> None:
    required = of(rule("required_checks", checks=["tests_green", "gate_passed", "person_approved"]))
    good = only(check_end(required, RunEnd(None, gate_passed=True, person_approved=True)))
    assert (good.outcome, good.effect) == ("ok", None)
    bad = only(check_end(required, RunEnd("2 of 9 failed.", gate_passed=False, person_approved=True)))
    assert (bad.outcome, bad.effect, bad.count) == ("found", "block", 2)
    assert bad.findings[0]["text"] == "The tests have to be green at the end. 2 of 9 failed."
    assert check_end(of(rule()), RunEnd(None, gate_passed=False, person_approved=False)) == []
    assert check_step(required, checks()) == []


# Verdicts


def test_the_strictest_effect_wins_whoever_set_the_rule() -> None:
    given = checks(file("db/1.sql"))
    project, person = of(rule(effect="approval")), of(rule(effect="block", id="2"), layer="person")
    verdict = verdict_of('"Build"', check_step([*project, *person], given))
    assert verdict.blocked == (
        '"Build" was stopped by a rule. Protected paths (own rule of the person who started the run): db/1.sql.'
    )
    assert verdict.question is None


def test_who_may_answer_follows_from_whose_rules_ask() -> None:
    given = checks(file("db/1.sql"))
    own = of(rule(effect="approval", id="2"), layer="person")
    alone = verdict_of('"Build"', check_step(own, given))
    assert (alone.question, alone.answered_by) == ('"Build" did something that needs approval. Go on?', "starter")
    both = verdict_of('"Build"', check_step([*of(rule(effect="approval")), *own], given))
    assert both.answered_by == "lead"
    assert both.context == (
        "Protected paths (rule of the project)\n- db/1.sql\n\n"
        "Protected paths (own rule of the person who started the run)\n- db/1.sql"
    )


def test_a_message_names_some_of_the_files_and_why_nothing_could_be_checked() -> None:
    many = checks(*(file(f"db/{number}.sql") for number in range(9)))
    blocked = verdict_of("The run", check_step(of(rule()), many)).blocked
    assert blocked and blocked.endswith("db/4.sql, and 4 more.")
    unchecked = verdict_of("The run", check_step(of(rule()), None)).blocked
    assert unchecked and "Not checked: VS Code did not tell what changed." in unchecked


def test_a_run_goes_on_when_no_rule_minds() -> None:
    verdict = verdict_of("The run", check_step(layered(None, None)[1:], checks()))
    assert (verdict.blocked, verdict.question) == (None, None)


# Gates


def scans(**found: list[dict[str, Any]]) -> dict[str, Any]:
    kinds = ("secrets", "dependencies", "risky_changes")
    return checks(file("a.test.ts"), scans=[scan(kind, *found.get(kind, [])) for kind in kinds])


SKIPPED = {"path": "a.test.ts", "line": 4, "kind": "skipped-test", "fingerprint": "skipped-test"}


def test_a_gate_says_no_because_of_a_note() -> None:
    results = check_step(layered(None, None), scans(risky_changes=[SKIPPED]))
    assert all(result.effect is None for result in results)
    for only_security in (True, False):
        found = judge(results, only_security=only_security)
        assert (found.passed, found.checked) == (False, True)
        assert found.reason == "Risky changes (rule of the project): a.test.ts:4: skipped test."
    clean = judge(check_step(layered(None, None), scans()), only_security=True)
    assert (clean.passed, clean.checked) == (True, True)


def test_a_gate_does_not_count_what_was_excepted_refused_or_approved() -> None:
    risky = DEFAULT_PROJECT_RULES[1]["id"]
    excepted = Excepted("e1", risky, "risky_changes", "a.test.ts", "skipped-test")
    assert judge(check_step(layered(None, None), scans(risky_changes=[SKIPPED]), [excepted]), only_security=True).passed
    other = Excepted("e1", risky, "risky_changes", "a.test.ts", "check-switched-off")
    found = check_step(layered(None, None), scans(risky_changes=[SKIPPED]), [other])
    assert not judge(found, only_security=True).passed
    refused = {"ruleId": "1", "how": "prevented", "path": "db/1.sql", "count": 1}
    assert judge(check_step(of(rule()), checks(actions=[refused])), only_security=False).passed
    approval = of(rule(effect="approval"))
    first = only(check_step(approval, checks(file("db/1.sql"))))
    assert not judge([first], only_security=False).passed
    approved = [Approved("1", "ada", first.findings, first.count)]
    assert judge(check_step(approval, checks(file("db/1.sql")), (), approved), only_security=False).passed


def test_a_gate_never_takes_a_check_that_did_not_run_for_one_that_passed() -> None:
    assert judge([], only_security=False).reason == NO_STEP
    broken = checks(scans=[scan("secrets"), scan("dependencies", problem="No audit."), scan("risky_changes")])
    found = judge(check_step(layered(None, None), broken), only_security=True)
    assert (found.passed, found.checked) == (False, False)
    assert found.reason == "New packages (rule of the project): Not checked: No audit."
    # The project took these rules away, so nobody looked.
    gone = judge(check_step(layered((1, []), None), scans()), only_security=True)
    assert (gone.passed, gone.checked) == (False, False)
    assert gone.reason == "The project has no rule for: New packages, Risky changes."
    assert judge(check_step(layered((1, []), None), scans()), only_security=False).passed


def test_a_gate_of_the_project_does_not_ask_for_the_rules_of_a_person() -> None:
    own = [*layered((1, []), None), *of(rule(effect="note"), layer="person")]
    assert judge(check_step(own, {**scans(), "files": [file("db/1.sql")]}), only_security=False).passed


def test_an_exception_for_one_finding_does_not_free_the_file_in_the_extension() -> None:
    item = {"id": "7", "kind": "dependencies", "effect": "block"}
    one = Excepted("e1", "7", "dependencies", "package-lock.json", "npm:left")
    assert "exceptions" not in for_window(of(item), [one])[0]
    whole = Excepted("e1", "7", "dependencies", "package-lock.json", None)
    assert for_window(of(item), [whole])[0]["exceptions"] == ["package-lock.json"]
