"""Checks a step or the end of a run and keeps what each rule said, in policy_results."""

import asyncio
from collections.abc import Sequence
from typing import Any

from sqlalchemy import RowMapping, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from app.db.tables import policy_results, step_assignments
from app.gates.tests_check import check_tests
from app.policies.check import NOT_SEEN, Approved, Result, RunEnd, check_end, check_step
from app.policies.rules import LayeredRule, exceptions_of, rules_of
from app.policies.words import details, question, why_blocked
from app.runs.store import ENDED, find_run
from app.workflows.compiler import PolicyRequest, PolicyVerdict
from app.workflows.state import Step, is_taken_over


class PolicyChecker:
    def __init__(self, engine: AsyncEngine, run_id: str) -> None:
        self.engine = engine
        self.run_id = run_id

    async def check(self, request: PolicyRequest) -> PolicyVerdict:
        """Asking again for the same step gives what was said the first time."""
        async with self.engine.begin() as connection:
            run = await find_run(connection, self.run_id, lock=True)
            if run is None or run["status"] in ENDED:
                return PolicyVerdict()
            results = await self._stored(connection, request.step_id)
            if not results:
                results = await self._check(connection, run, request)
                if results:
                    rows = [_row(self.run_id, request.step_id, result) for result in results]
                    await connection.execute(insert(policy_results).values(rows))
        return verdict_of(f'"{request.label}"' if request.step_id else "The run", results)

    async def _check(self, connection: AsyncConnection, run: RowMapping, request: PolicyRequest) -> list[Result]:
        rules = await rules_of(connection, run)
        if request.step_id is None:
            if not any(item.rule["kind"] == "required_checks" for item in rules):
                return []
            return check_end(rules, await self._end(connection, request.steps))
        query = select(step_assignments.c.result).where(
            step_assignments.c.run_id == self.run_id,
            step_assignments.c.step_id == request.step_id,
            step_assignments.c.phase == "execute",
        )
        handed_in = (await connection.execute(query)).scalar_one_or_none() or {}
        exceptions = await exceptions_of(connection, str(run["project_id"]))
        approved = await self._approved(connection)
        # Thousands of files and many patterns take a moment, and other runs must not wait for it.
        return await asyncio.to_thread(check_step, rules, handed_in.get("checks"), exceptions, approved)

    async def _end(self, connection: AsyncConnection, steps: Sequence[Step]) -> RunEnd:
        tests = await check_tests(connection, self.run_id)
        gates = {step["nodeId"]: step["gatePass"] for step in steps if step["kind"] == "gate"}
        approvals = [step["approval"] for step in steps if step["approval"] and not is_taken_over(step)]
        by_rule = await self._approved(connection)
        return RunEnd(
            tests_problem=None if tests.passed else tests.reason,
            # The last verdict of each gate counts: one that said no first can say yes later.
            gate_passed=bool(gates) and all(gates.values()),
            person_approved=any(approval["approved"] for approval in approvals) or bool(by_rule),
        )

    async def _stored(self, connection: AsyncConnection, step_id: str | None) -> list[Result]:
        columns = policy_results.c
        query = (
            select(policy_results)
            .where(columns.run_id == self.run_id, columns.step_id.is_not_distinct_from(step_id))
            .order_by(columns.created_at, columns.id)
        )
        return [result_of(row) for row in (await connection.execute(query)).mappings()]

    async def _approved(self, connection: AsyncConnection) -> list[Approved]:
        columns = policy_results.c
        query = (
            select(policy_results)
            .where(columns.run_id == self.run_id, columns.decision == "approved")
            .order_by(columns.decided_at)
        )
        return [
            Approved(row["rule_id"], str(row["decided_by"] or ""), tuple(row["findings"]), row["count"])
            for row in (await connection.execute(query)).mappings()
        ]


def _row(run_id: str, step_id: str | None, result: Result) -> dict[str, Any]:
    return {
        "run_id": run_id,
        "step_id": step_id,
        "rule_id": result.layered.rule["id"],
        "layer": result.layered.layer,
        "rule": result.layered.rule,
        "version": result.layered.version,
        "outcome": result.outcome,
        "how": result.how,
        "findings": list(result.findings),
        "count": result.count,
        "reason": result.reason,
        "decision": "approved" if result.approved_by is not None else None,
        "decided_by": result.approved_by or None,
        "decided_at": func.now() if result.approved_by is not None else None,
    }


def result_of(row: RowMapping) -> Result:
    rule = row["rule"]
    return Result(
        layered=LayeredRule(row["layer"], row["version"], rule),
        outcome=row["outcome"],
        how=row["how"],
        findings=tuple(row["findings"]),
        count=row["count"],
        reason=row["reason"],
        approved_by=str(row["decided_by"] or "") if row["decision"] == "approved" else None,
        is_harmless=rule["kind"] == "commands" and row["outcome"] == "not_checked" and row["reason"] == NOT_SEEN,
    )


def verdict_of(what: str, results: Sequence[Result]) -> PolicyVerdict:
    """The strictest effect wins, whoever set the rule."""
    blocking = [result for result in results if result.effect == "block"]
    if blocking:
        return PolicyVerdict(blocked=why_blocked(what, blocking))
    asking = [result for result in results if result.effect == "approval"]
    if not asking:
        return PolicyVerdict()
    is_own = all(result.layered.layer == "person" for result in asking)
    return PolicyVerdict(question=question(what), context=details(asking), answered_by="starter" if is_own else "lead")
