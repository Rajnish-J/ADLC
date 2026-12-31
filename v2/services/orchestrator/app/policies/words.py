"""What people read about the rules: why a run stopped, and what it asks them."""

from collections.abc import Sequence

from app.policies.check import Finding, Result

FILES_SHOWN = 5
FILES_ASKED = 50
NAMES = {
    "secrets": "Secrets",
    "protected_paths": "Protected paths",
    "commands": "Commands that may not run",
    "size": "Size of the change",
    "dependencies": "New packages",
    "risky_changes": "Risky changes",
    "required_checks": "Required checks",
}
OWNERS = {
    "platform": "holds everywhere",
    "project": "rule of the project",
    "person": "own rule of the person who started the run",
}


def _title(result: Result) -> str:
    kind = result.layered.rule["kind"]
    return f"{NAMES.get(kind, kind)} ({OWNERS[result.layered.layer]})"


def _place(finding: Finding) -> str:
    """Where it is and what. The value of a secret is not in a finding."""
    path, line, kind, text = finding["path"], finding["line"], finding["kind"], finding["text"]
    where = f"{path}:{line}" if path and line else path
    what = text or (kind.replace("-", " ") if kind else None)
    return ": ".join(part for part in (where, what) if part)


def _places(result: Result, most: int) -> list[str]:
    left = [finding for finding in result.findings if finding["exceptionId"] is None]
    shown = [_place(finding) for finding in left[:most]]
    more = result.count - len(shown)
    return [*shown, *([f"and {more} more"] if shown and more > 0 else [])]


def why_blocked(what: str, results: Sequence[Result]) -> str:
    """The error of the run. `what` is the step, or the run as a whole."""
    return f"{what} was stopped by {'a rule' if len(results) == 1 else 'rules'}. {summary(results)}"


def summary(results: Sequence[Result]) -> str:
    """What each rule said, in one line."""
    parts = []
    for result in results:
        places = ", ".join(_places(result, FILES_SHOWN))
        said = f"Not checked: {result.reason}" if result.outcome == "not_checked" else places or "found something"
        parts.append(f"{_title(result)}: {said}".rstrip("."))
    return f"{'. '.join(parts)}."


def question(what: str) -> str:
    return f"{what} did something that needs approval. Go on?"


def details(results: Sequence[Result]) -> str:
    """The rules that ask, and the files."""
    parts = []
    for result in results:
        lines = [f"- {place}" for place in _places(result, FILES_ASKED)]
        if result.reason:
            lines.append(f"Not checked: {result.reason}")
        elif not lines:
            lines.append(f"{result.count} times.")
        parts.append("\n".join([_title(result), *lines]))
    return "\n\n".join(parts)
