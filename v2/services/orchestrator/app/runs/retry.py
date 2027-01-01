"""Trying again from a step of an earlier run (ADR 0012). The new run is a full one, with its own approvals and budget.
It takes over the steps before that one, and the graph goes through them without doing them (app/workflows/compiler.py).
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal

from sqlalchemy import RowMapping, select
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import run_evaluations, run_steps, workflows
from app.errors import conflict, not_found
from app.gates.policy import TESTS_PASS
from app.runs.store import ENDED, find_run
from app.workflows.state import Retry, Step, iso

GONE = "The run this one tries again from was deleted. Start a new run."


@dataclass(frozen=True)
class RetryRequest:
    run_id: str
    step_id: str
    instruction: str | None = None
    harness: str | None = None
    """Left out, the one of the earlier run. The same holds for the model."""
    model: str | None = None
    workflow: Literal["same", "current"] = "same"
    client_id: str | None = None


async def find_start(connection: AsyncConnection, request: RetryRequest) -> tuple[RowMapping, RowMapping]:
    """The earlier run and the step to start at. Refuses what cannot be a start."""
    run = await find_run(connection, request.run_id)
    if run is None:
        raise not_found("There is no such run.")
    if run["purpose"] == "benchmark":
        raise conflict("benchmark_run", "This run is a try of a benchmark. Each try starts from the same files.")
    if run["status"] not in ENDED:
        raise conflict(
            "run_active", "This run is still going on. Cancel it before you try again from one of its steps."
        )
    query = select(run_steps).where(run_steps.c.run_id == request.run_id, run_steps.c.step_id == request.step_id)
    step = (await connection.execute(query)).mappings().one_or_none()
    if step is None:
        raise not_found("There is no such step.")
    if step["kind"] != "agent":
        raise conflict("not_agent_step", "A run can only start again at a step of an agent.")
    if step["taken_from_run_id"]:
        raise conflict("step_taken_over", "This run did not do the step itself. Try again from the run that did.")
    return run, step


async def workflow_for(connection: AsyncConnection, run: RowMapping, step: RowMapping, which: str) -> dict[str, Any]:
    """The workflow of the new run, as the columns of its row."""
    if which == "same":
        return {
            "workflow_id": run["workflow_id"],
            "workflow_version": run["workflow_version"],
            "workflow_name": run["workflow_name"],
            "spec_snapshot": run["spec_snapshot"],
        }
    query = select(workflows).where(workflows.c.id == run["workflow_id"])
    now = (await connection.execute(query)).mappings().one_or_none() if run["workflow_id"] else None
    if now is None:
        raise conflict("workflow_gone", "The workflow was deleted. Use the version of the first run.")
    if not any(node["id"] == step["node_id"] and node["kind"] == "agent" for node in now["spec"].get("nodes", [])):
        raise conflict("step_gone", "The workflow has no such step any more. Use the version of the first run.")
    return {
        "workflow_id": now["id"],
        "workflow_version": now["version"],
        "workflow_name": now["name"],
        "spec_snapshot": now["spec"],
    }


async def taken_over(connection: AsyncConnection, run: RowMapping) -> Retry | None:
    """What a new run takes over when it starts. None for a run that starts at its beginning."""
    if run["from_step_id"] is None:
        return None
    if run["parent_run_id"] is None:
        raise conflict("parent_gone", GONE)
    parent_id = str(run["parent_run_id"])
    query = select(run_steps).where(run_steps.c.run_id == parent_id).order_by(run_steps.c.seq)
    steps = (await connection.execute(query)).mappings().all()
    start = next((step for step in steps if step["step_id"] == run["from_step_id"]), None)
    if start is None:
        raise conflict("parent_gone", GONE)
    findings = await _findings(connection, parent_id)
    done = [step for step in steps if _counts(step, start)]
    return {
        "from_step_id": start["step_id"],
        "instruction": run["retry_instruction"],
        "steps": {step["step_id"]: _step(step, parent_id, findings.get(step["step_id"])) for step in done},
    }


def _counts(step: RowMapping, start: RowMapping) -> bool:
    """Whether a step is taken over: it was done when the other one began. An approval does not count for a new run, so
    a person is asked again. A rejection does, because it allows nothing and only shows the way that the run took. An
    agent step that failed counts too: nothing begins after one, unless the workflow goes on."""
    done = ("succeeded", "failed") if step["kind"] == "agent" else ("succeeded",)
    if step["kind"] not in ("agent", "gate", "approval") or step["status"] not in done:
        return False
    if step["seq"] >= start["seq"] or step["finished_at"] is None or step["finished_at"] > start["started_at"]:
        return False
    return step["kind"] != "approval" or not (step["approval"] or {}).get("approved")


async def _findings(connection: AsyncConnection, run_id: str) -> dict[str, dict[str, Any]]:
    """By gate step: what it found about the tests, for the step after it."""
    columns = run_evaluations.c
    query = select(columns.step_id, columns.reason, columns.details).where(
        columns.run_id == run_id, columns.evaluator == TESTS_PASS, columns["pass"].is_(False)
    )
    return {
        row.step_id: {"reason": row.reason, "sessionId": (row.details or {}).get("sessionId")}
        for row in await connection.execute(query)
    }


def _step(row: RowMapping, parent_id: str, findings: dict[str, Any] | None) -> Step:
    """A step for the state of the new run. What it cost was paid by the run that did it."""

    def time(value: datetime | None) -> str | None:
        return iso(value) if value else None

    return {
        "stepId": row["step_id"],
        "nodeId": row["node_id"],
        "kind": row["kind"],
        "label": row["label"],
        "status": row["status"],
        "agentSlug": row["agent_slug"],
        "skills": list(row["skills"]),
        "skillsUsed": list(row["skills_used"]),
        "harness": row["harness"],
        "model": row["model"],
        "plan": row["plan"],
        "output": row["output"],
        "error": row["error"],
        # The approval of a plan let the other run work on it. This run does not do that work.
        "approval": row["approval"] if row["kind"] == "approval" else None,
        "gatePass": row["gate_pass"],
        "gateReason": row["gate_reason"],
        "changedFiles": list(row["changed_files"]),
        "toolCalls": None,
        "tokensIn": None,
        "tokensOut": None,
        "startedAt": time(row["started_at"]),
        "finishedAt": time(row["finished_at"]),
        "takenFromRunId": str(row["taken_from_run_id"] or parent_id),
        **({"findings": findings} if row["kind"] == "gate" and not row["gate_pass"] and findings else {}),
    }
