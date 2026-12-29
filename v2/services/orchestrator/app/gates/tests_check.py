"""The check `tests_pass`: whether the tests of the project pass on the code as it is now. It needs no AI.

The extension reports each test run with a hash of all files (the tree) as they were when it began, and each step with
the tree as it was when the step was handed in. Only test runs on that same tree count, so that nobody can test, change
the code and hand it in.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import debug_sessions, projects, runs, step_assignments, test_runs

NOT_SET_UP = "The project does not say how it is tested. Its owner or a lead can set that."
NO_RUN = "No tests ran in this run. The coding agent needs the test tools of ADLC, or a person runs them in VS Code."
UNKNOWN_CODE = "It is not known whether the tests ran on the current code. That needs a git repository."
STALE = (
    "Files changed after the tests ran, so the result says nothing about the current code. Run the tests again. "
    "A file that the tests write counts too, unless git ignores it."
)
PARTIAL = "Only some of the test files ran on the current code. Run all of them."


@dataclass(frozen=True)
class RanTests:
    """What a gate has to know of a test run."""

    id: str
    name: str
    passed: int
    failed: int
    broken: int
    exit_code: int | None
    problem: str | None
    tree_hash: str | None
    is_partial: bool

    @property
    def is_good(self) -> bool:
        return all_passed(self.passed, self.failed, self.broken, self.exit_code, self.problem)

    def describe(self) -> str:
        if self.is_good:
            return f"{self.name}: all {self.passed} passed."
        said = []
        if self.failed:
            said.append(f"{self.failed} of {self.passed + self.failed} failed.")
        if self.broken:
            said.append(f"{self.broken} {'file' if self.broken == 1 else 'files'} could not be loaded.")
        if self.problem:
            said.append(self.problem)
        return f"{self.name}: {' '.join(said) or 'the tests did not pass.'}"


@dataclass(frozen=True)
class Judged:
    passed: bool
    reason: str
    checked: bool = True
    """False when there was nothing to go by."""
    failing: tuple[str, ...] = ()
    """The test runs that did not pass."""


def all_passed(passed: int, failed: int, broken: int, exit_code: int | None, problem: str | None) -> bool:
    """As `testsPassed` in packages/contracts/src/debug.ts: "nothing failed" is not enough."""
    return passed > 0 and failed == 0 and broken == 0 and exit_code == 0 and problem is None


def judge_tests(ran: Sequence[RanTests], tree: str | None, commands: Sequence[str]) -> Judged:
    """`ran` is in the order of time. `tree` is the code as it is now. `commands` are those of the project."""
    if not ran:
        return Judged(False, NO_RUN if commands else NOT_SET_UP, checked=False)
    current = [run for run in ran if tree is not None and run.tree_hash == tree]
    if current:
        return _of_current(current, commands)
    if tree is not None and ran[-1].tree_hash is not None:
        return Judged(False, STALE)
    # Nothing is known about the code, but a failure is still one.
    result = _of_current(ran, commands)
    return result if result.failing else Judged(False, UNKNOWN_CODE, checked=False)


def _of_current(ran: Sequence[RanTests], commands: Sequence[str]) -> Judged:
    latest: dict[str, RanTests] = {}
    for run in ran:
        # That some of the files pass neither proves nor disproves anything about the others.
        if not (run.is_partial and run.is_good):
            latest[run.name] = run
    if not latest:
        return Judged(False, PARTIAL)
    failing = [run for run in latest.values() if not run.is_good]
    if failing:
        reason = " ".join(run.describe() for run in failing)
        return Judged(False, reason, failing=tuple(run.id for run in failing))
    left_out = [name for name in commands if name not in latest]
    parts = [run.describe() for run in latest.values()]
    if left_out:
        parts.append(f"Not run: {', '.join(left_out)}.")
    return Judged(True, " ".join(parts))


async def check_tests(connection: AsyncConnection, run_id: str) -> Judged:
    """Judges what is known about the tests of a run now."""
    columns = (
        test_runs.c.id,
        test_runs.c.name,
        test_runs.c.passed,
        test_runs.c.failed,
        test_runs.c.broken,
        test_runs.c.exit_code,
        test_runs.c.problem,
        test_runs.c.tree_hash,
        test_runs.c.is_partial,
    )
    order = (test_runs.c.finished_at, test_runs.c.created_at)
    rows = (await connection.execute(select(*columns).where(test_runs.c.run_id == run_id).order_by(*order))).mappings()
    ran = [RanTests(**row) for row in rows]
    submitted = (
        select(step_assignments.c.result)
        .where(
            step_assignments.c.run_id == run_id,
            step_assignments.c.phase == "execute",
            step_assignments.c.status == "submitted",
        )
        .order_by(step_assignments.c.submitted_at.desc())
        .limit(1)
    )
    result = (await connection.execute(submitted)).scalar_one_or_none() or {}
    settings = select(projects.c.settings).join(runs, runs.c.project_id == projects.c.id).where(runs.c.id == run_id)
    return judge_tests(ran, result.get("treeHash"), command_names((await connection.execute(settings)).scalar_one()))


def command_names(settings: Any) -> list[str]:
    """The names of the test commands in the settings of a project."""
    testing = settings.get("testing") if isinstance(settings, dict) else None
    commands = testing.get("commands") if isinstance(testing, dict) else None
    if not isinstance(commands, list):
        return []
    return [str(command["name"]) for command in commands if isinstance(command, dict) and command.get("name")]


async def session_about(connection: AsyncConnection, failing: Sequence[str]) -> tuple[str, str] | None:
    """The id and status of the newest debug session about one of these test runs."""
    if not failing:
        return None
    query = (
        select(debug_sessions.c.id, debug_sessions.c.status)
        .where(debug_sessions.c.test_run_id.in_(failing))
        .order_by(debug_sessions.c.created_at.desc())
        .limit(1)
    )
    row = (await connection.execute(query)).one_or_none()
    return (row.id, row.status) if row else None
