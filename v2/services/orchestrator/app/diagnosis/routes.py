"""What the gateway asks for about failures: keep a test run, open a session, diagnose again, rate and close.

The gateway has checked who may do it and that everything belongs to the project (apps/api/src/debug/service.ts), and
has taken secrets out of the texts.
"""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import Depends, Request
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from app.diagnosis.store import NewSession, TestReport
from app.runs.runtime import Runtime
from app.security import Caller, gateway_router, require_gateway

router = gateway_router()

Count = Annotated[int, Field(ge=0, le=2**31 - 1, strict=True)]
Short = Annotated[str, Field(max_length=20_000)]


class _Body(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, extra="forbid")


class ResultBody(_Body):
    name: Short | None
    file: Short | None
    line: Count | None
    status: Literal["passed", "failed", "skipped"]
    duration_ms: Count | None
    retries: Count
    error: Short | None = None
    stack: Short | None = None
    signature: Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")] | None = None


class CiTestRunBody(_Body):
    """What the gateway makes of a test report from CI."""

    keep_days: Annotated[int, Field(ge=1, le=90, strict=True)]
    id: UUID
    step_id: Short | None = None
    runner: Annotated[str, Field(pattern=r"^[a-z]{1,40}$")]
    name: Short
    command: Short | None = None
    commit_sha: Short | None
    tree_hash: Short | None
    passed: Count
    failed: Count
    skipped: Count
    broken: Count
    exit_code: Annotated[int, Field(ge=-(2**31), le=2**31 - 1, strict=True)] | None
    problem: Short | None
    is_healthy: Annotated[bool, Field(strict=True)] | None
    is_partial: Annotated[bool, Field(strict=True)]
    started_at: AwareDatetime
    finished_at: AwareDatetime
    results: Annotated[list[ResultBody], Field(max_length=2_000)]


class TestRunBody(CiTestRunBody):
    """What the gateway makes of TestReportSchema in packages/contracts/src/debug.ts."""

    __test__ = False

    client_id: Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{8,64}$")]


class SessionBody(_Body):
    trigger: Literal["person", "agent"]
    step_id: Short | None = None
    test_run_id: UUID | None = None


class RatingBody(_Body):
    diagnosis_id: UUID
    verdict: Literal["right", "wrong"] | None
    right_cause: Count | None = None


class CloseBody(_Body):
    status: Literal["resolved", "dismissed"]
    resolution: Short | None = None


def _runtime(request: Request) -> Runtime:
    runtime: Runtime = request.app.state.runtime
    return runtime


Who = Annotated[Caller, Depends(require_gateway)]
Service = Annotated[Runtime, Depends(_runtime)]


@router.post("/runs/{run_id}/test-runs")
async def test_run(run_id: UUID, body: TestRunBody, caller: Who, service: Service) -> dict[str, str | None]:
    report = _report(run_id, body)
    return {"sessionId": await service.diagnoser.report(caller.user_id, body.client_id, body.keep_days, report)}


@router.post("/runs/{run_id}/ci-test-runs")
async def ci_test_run(run_id: UUID, body: CiTestRunBody, caller: Who, service: Service) -> dict[str, str | None]:
    """CI tests a commit long after the run ended, and any person who may debug the run can ask for this."""
    report = _report(run_id, body)
    return {"sessionId": await service.diagnoser.report(caller.user_id, None, body.keep_days, report)}


def _report(run_id: UUID, body: CiTestRunBody) -> TestReport:
    values = body.model_dump(exclude={"client_id", "keep_days", "id", "results"})
    return TestReport(str(body.id), str(run_id), values, [result.model_dump() for result in body.results])


@router.post("/runs/{run_id}/debug-sessions", status_code=201)
async def open_session(run_id: UUID, body: SessionBody, caller: Who, service: Service) -> dict[str, str]:
    test_run_id = str(body.test_run_id) if body.test_run_id else None
    session = NewSession(str(run_id), body.trigger, body.step_id, test_run_id, caller.user_id)
    return {"id": await service.diagnoser.request(session)}


@router.post("/debug-sessions/{session_id}/diagnose", status_code=204)
async def diagnose_again(session_id: UUID, service: Service) -> None:
    await service.diagnoser.again(str(session_id))


@router.post("/debug-sessions/{session_id}/rating", status_code=204)
async def rate(session_id: UUID, body: RatingBody, caller: Who, service: Service) -> None:
    diagnosis_id = str(body.diagnosis_id)
    await service.diagnoser.rate(str(session_id), diagnosis_id, caller.user_id, body.verdict, body.right_cause)


@router.post("/debug-sessions/{session_id}/close", status_code=204)
async def close(session_id: UUID, body: CloseBody, caller: Who, service: Service) -> None:
    await service.diagnoser.close_one(str(session_id), caller.user_id, body.status, body.resolution)
