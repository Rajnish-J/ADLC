"""The checks `policy_clean` and `security_checks` of a gate: what the rules of the project found in the work so far.

They need no AI and check nothing themselves. Each step is checked against the rules when it is handed in, with
everything that changed since the run began. So what was said about the latest step is about the code as it is now. A
rule that only writes a note lets the run go on, and a gate can still say no because of it.
"""

from collections.abc import Sequence
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import policy_results
from app.policies.check import Result
from app.policies.service import result_of
from app.policies.words import NAMES, summary

SECURITY_KINDS = ("secrets", "dependencies", "risky_changes")
NO_STEP = "No step of this run was checked against the rules yet."
CLEAN = "No rule of the project found anything."
CLEAN_SECURITY = "No secret, new package or risky change was found."


@dataclass(frozen=True)
class Judged:
    passed: bool
    checked: bool
    """False when some of it could not be checked, and nothing was found in the rest."""
    reason: str


def judge(results: Sequence[Result], *, only_security: bool) -> Judged:
    # The rules that people set for themselves are not those of the project, whose gate it is.
    mine = [
        result
        for result in results
        if result.layered.layer != "person" and (not only_security or result.layered.rule["kind"] in SECURITY_KINDS)
    ]
    if not mine:
        return Judged(False, False, NO_STEP)
    # What was refused never happened. What a person approved is no problem any more.
    open_ones = [result for result in mine if result.how == "detected" and result.approved_by is None]
    found = [result for result in open_ones if result.outcome == "found"]
    if found:
        return Judged(False, True, summary(found))
    unchecked = [result for result in open_ones if result.outcome == "not_checked" and not result.is_harmless]
    if unchecked:
        return Judged(False, False, summary(unchecked))
    without = [kind for kind in SECURITY_KINDS if kind not in {result.layered.rule["kind"] for result in mine}]
    if only_security and without:
        return Judged(False, False, f"The project has no rule for: {', '.join(NAMES[kind] for kind in without)}.")
    return Judged(True, True, CLEAN_SECURITY if only_security else CLEAN)


async def check_rules(connection: AsyncConnection, run_id: str, *, only_security: bool) -> Judged:
    columns = policy_results.c
    # Everything about one step is written at once.
    latest = (
        select(columns.step_id)
        .where(columns.run_id == run_id, columns.step_id.is_not(None))
        .order_by(columns.created_at.desc())
        .limit(1)
        .scalar_subquery()
    )
    query = (
        select(policy_results)
        .where(columns.run_id == run_id, columns.step_id == latest)
        .order_by(columns.created_at, columns.id)
    )
    return judge(
        [result_of(row) for row in (await connection.execute(query)).mappings()],
        only_security=only_security,
    )
