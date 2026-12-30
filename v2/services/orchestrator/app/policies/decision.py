"""What a person decided about the rules that asked."""

from sqlalchemy import and_, func, not_, update
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import policy_results
from app.runs.store import add_decision
from app.workflows.compiler import RUN_END


async def save_decision(
    connection: AsyncConnection, run_id: str, step_id: str, *, approved: bool, user_id: str
) -> None:
    """Writes it to each rule that asked, so that it holds for these files for the rest of the run. The row of the run
    is locked."""
    columns = policy_results.c
    unseen = and_(columns.rule["kind"].astext == "commands", columns.outcome == "not_checked")
    await connection.execute(
        update(policy_results)
        .where(
            columns.run_id == run_id,
            columns.step_id.is_not_distinct_from(None if step_id == RUN_END else step_id),
            columns.rule["effect"].astext == "approval",
            columns.how == "detected",
            columns.outcome != "ok",
            not_(unseen),
            columns.decision.is_(None),
        )
        .values(decision="approved" if approved else "rejected", decided_by=user_id, decided_at=func.now())
    )
    await add_decision(connection, run_id, step_id, approved=approved, user_id=user_id)
