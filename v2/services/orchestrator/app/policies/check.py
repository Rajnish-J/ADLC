"""Checks a step, or a whole run, against the rules. Plain code without AI, a database or a clock.

What it goes by comes from git and the extension (RunChecksSchema in packages/contracts/src/policies.ts), never from
what the coding agent says about itself. What is missing counts as not checked, and that has the same effect as a
finding.
"""

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field, replace
from typing import Any, Literal

from app.policies.paths import matches_path
from app.policies.rules import Excepted, LayeredRule

Finding = dict[str, Any]
"""As PolicyFindingSchema."""
Checks = dict[str, Any]
"""As RunChecksSchema."""

FINDINGS_MAX = 200
"""How many are kept. The count has all."""

NO_CHECKS = (
    "VS Code did not tell what changed. Update the ADLC extension, and check that the folder is a git repository."
)
TOO_MANY = "Too many files changed to check each of them."
NOT_SEEN = "This coding agent does not tell which commands it runs."
NO_SCAN = "This version of the extension does not check it."


@dataclass(frozen=True)
class Result:
    """What one rule said, with the columns of policy_results."""

    layered: LayeredRule
    outcome: Literal["ok", "found", "not_checked"]
    how: Literal["prevented", "detected"] = "detected"
    findings: tuple[Finding, ...] = ()
    """Also those that are excepted, with the exception."""
    count: int = 0
    """Without those that are excepted."""
    reason: str | None = None
    approved_by: str | None = None
    """Who approved the same thing in the same files earlier in the run."""
    is_harmless: bool = False
    """It could not be checked, and never could be: the run goes on."""

    @property
    def effect(self) -> str | None:
        """What it does to the run. None when it lets it go on."""
        if self.outcome == "ok" or self.how == "prevented" or self.is_harmless:
            return None
        effect: str = self.layered.rule["effect"]
        return None if effect == "note" or (effect == "approval" and self.approved_by) else effect


@dataclass(frozen=True)
class Approved:
    """What a person approved earlier in the run."""

    rule_id: str
    by: str
    findings: tuple[Finding, ...]
    count: int


@dataclass(frozen=True)
class RunEnd:
    """What is known of a run whose steps are done."""

    tests_problem: str | None
    """Why the tests are not known to be green. None when they are."""
    gate_passed: bool
    person_approved: bool


def _finding(path: str | None = None, **more: Any) -> Finding:
    empty = {"line": None, "kind": None, "text": None, "fingerprint": None, "digest": None, "exceptionId": None}
    return {"path": path, **empty, **more}


@dataclass
class _Facts:
    checks: Checks
    digests: dict[str, str] = field(init=False)

    def __post_init__(self) -> None:
        self.digests = {file["path"]: file["digest"] for file in self.checks["files"]}


def _protected_paths(rule: dict[str, Any], facts: _Facts) -> tuple[list[Finding], int, str | None]:
    found = [
        _finding(path, digest=file["digest"])
        for file in facts.checks["files"]
        # Moving a file away changes it at its old place.
        for path in dict.fromkeys([file["path"], file.get("oldPath") or file["path"]])
        if any(matches_path(pattern, path) for pattern in rule["paths"])
    ]
    is_cut = facts.checks["fileCount"] > len(facts.checks["files"])
    return found, len(found), TOO_MANY if is_cut else None


def _size(rule: dict[str, Any], facts: _Facts) -> tuple[list[Finding], int, str | None]:
    count, most = facts.checks["fileCount"], rule["maxFiles"]
    if count <= most:
        return [], 0, None
    return [_finding(text=f"{count} files changed. At most {most} may.", digest=str(count))], 1, None


def _scan(rule: dict[str, Any], facts: _Facts) -> tuple[list[Finding], int, str | None]:
    scan = next((item for item in facts.checks["scans"] if item["scan"] == rule["kind"]), None)
    if scan is None:
        return [], 0, NO_SCAN
    found = [
        _finding(**{**item, "digest": facts.digests.get(item["path"]) if item["path"] else None})
        for item in scan["findings"]
    ]
    return found, max(scan["count"], len(found)), scan["problem"]


_FILE_CHECKS: dict[str, Callable[[dict[str, Any], _Facts], tuple[list[Finding], int, str | None]]] = {
    "protected_paths": _protected_paths,
    "size": _size,
    "secrets": _scan,
    "dependencies": _scan,
    "risky_changes": _scan,
}


def check_step(
    rules: Iterable[LayeredRule],
    checks: Checks | None,
    exceptions: Sequence[Excepted] = (),
    approved: Sequence[Approved] = (),
) -> list[Result]:
    """What each rule says about everything that changed since the run began."""
    results: list[Result] = []
    facts = _Facts(checks) if checks else None
    for item in rules:
        rule = item.rule
        kind = rule["kind"]
        if kind == "required_checks":  # Only the end of the run can say it.
            continue
        if facts is None:
            results.append(Result(item, "not_checked", reason=NO_CHECKS))
            continue
        prevented, detected = _actions(rule["id"], facts.checks)
        if prevented:
            results.append(Result(item, "found", "prevented", *_kept(prevented)))
        if kind == "commands":
            if detected:
                results.append(Result(item, "found", "detected", *_kept(detected)))
            elif facts.checks["commandsSeen"]:
                results.append(Result(item, "ok"))
            else:
                results.append(Result(item, "not_checked", reason=NOT_SEEN, is_harmless=True))
            continue
        check = _FILE_CHECKS.get(kind)
        if check is None:  # From a newer version of the platform.
            results.append(Result(item, "not_checked", reason=f'The rule "{kind}" is not known here.'))
            continue
        findings, count, problem = check(rule, facts)
        results.append(_judged(item, findings, count, problem, exceptions, approved))
    return results


def _judged(
    item: LayeredRule,
    findings: list[Finding],
    count: int,
    problem: str | None,
    exceptions: Sequence[Excepted],
    approved: Sequence[Approved],
) -> Result:
    # An exception from a rule is not one from another rule that has its id later.
    mine = [one for one in exceptions if (one.rule_id, one.kind) == (item.rule["id"], item.rule["kind"])]
    marked = [{**finding, "exceptionId": _excepted(finding, mine)} for finding in findings]
    left = [finding for finding in marked if finding["exceptionId"] is None]
    # Those that did not fit in the request cannot be excepted by name.
    open_count = count - (len(marked) - len(left))
    kept = tuple([*left, *(finding for finding in marked if finding["exceptionId"])][:FINDINGS_MAX])
    if open_count > 0:
        result = Result(item, "found", findings=kept, count=open_count, reason=problem)
        # A part that nobody could check was not approved either.
        return result if problem else replace(result, approved_by=_approver(item, left, open_count, approved))
    if problem:
        return Result(item, "not_checked", findings=kept, reason=problem)
    return Result(item, "ok", findings=kept)


def _excepted(finding: Finding, exceptions: Sequence[Excepted]) -> str | None:
    for one in exceptions:
        if one.path == finding["path"] and one.fingerprint in (None, finding["fingerprint"]):
            return one.id
    return None


def _same(finding: Finding) -> tuple[Any, ...]:
    return tuple(finding[name] for name in ("path", "digest", "kind", "text", "fingerprint"))


def _approver(item: LayeredRule, left: list[Finding], count: int, approved: Sequence[Approved]) -> str | None:
    """Who approved all of it earlier in the run. A file that changed since then is another one."""
    mine = [one for one in approved if one.rule_id == item.rule["id"]]
    if not mine or count > len(left):
        return None
    if item.rule["kind"] == "size":
        files = int(left[0]["digest"])
        return next((one.by for one in mine if any(int(old["digest"]) >= files for old in one.findings)), None)
    known = {_same(finding) for one in mine for finding in one.findings if finding["digest"]}
    return mine[-1].by if all(_same(finding) in known for finding in left) else None


def _actions(rule_id: str, checks: Checks) -> tuple[list[tuple[Finding, int]], list[tuple[Finding, int]]]:
    """What the coding agent tried, and what it did although the rule forbids it."""
    found: dict[str, list[tuple[Finding, int]]] = {"prevented": [], "detected": []}
    for action in checks["actions"]:
        if action["ruleId"] == rule_id:
            found[action["how"]].append((_finding(action["path"]), action["count"]))
    return found["prevented"], found["detected"]


def _kept(actions: list[tuple[Finding, int]]) -> tuple[tuple[Finding, ...], int]:
    findings = tuple(finding for finding, _ in actions if finding["path"])
    return findings[:FINDINGS_MAX], sum(count for _, count in actions)


REQUIRED = {
    "tests_green": "The tests have to be green at the end.",
    "gate_passed": "No quality gate passed in this run.",
    "person_approved": "No person approved anything in this run.",
}


def check_end(rules: Iterable[LayeredRule], end: RunEnd) -> list[Result]:
    """What the rules about the end of a run say."""
    results: list[Result] = []
    for item in rules:
        if item.rule["kind"] != "required_checks":
            continue
        problems = {
            "tests_green": f"{REQUIRED['tests_green']} {end.tests_problem}" if end.tests_problem else None,
            "gate_passed": None if end.gate_passed else REQUIRED["gate_passed"],
            "person_approved": None if end.person_approved else REQUIRED["person_approved"],
        }
        missing = [
            _finding(kind=check, text=(problems.get(check) or "")[:500])
            for check in item.rule["checks"]
            if problems.get(check)
        ]
        results.append(Result(item, "found" if missing else "ok", findings=tuple(missing), count=len(missing)))
    return results
