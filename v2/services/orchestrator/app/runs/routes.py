"""What the gateway asks for: start, claim, cancel, approve or reject, and delete what was captured.

The gateway has checked who may do it, and that everything belongs to the project (apps/api/src/runs/service.ts). Here
are the rules about the state of a run. docs/dev/runs-approvals-sse describes the contract.
"""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from app.runs.evidence import delete_evidence
from app.runs.retry import RetryRequest
from app.runs.runner import RunRequest
from app.runs.runtime import Runtime
from app.security import Caller, gateway_router, require_gateway

router = gateway_router()

ClientId = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{8,64}$")]


class _Body(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel)


class StartBody(_Body):
    project_id: UUID
    workflow_id: UUID
    harness: Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9-]{0,39}$")]
    story_id: UUID | None = None
    task_id: UUID | None = None
    prompt: Annotated[str, Field(min_length=1)] | None = None
    model: str | None = None
    client_id: ClientId | None = None
    purpose: Literal["work", "benchmark"] = "work"


class RetryBody(_Body):
    step_id: Annotated[str, Field(min_length=1, max_length=200)]
    instruction: Annotated[str, Field(min_length=1)] | None = None
    harness: Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9-]{0,39}$")] | None = None
    model: str | None = None
    workflow: Literal["same", "current"] = "same"
    client_id: ClientId | None = None


class ClaimBody(_Body):
    client_id: ClientId


class CancelBody(_Body):
    reason: str | None = None


class ApprovalBody(_Body):
    step_id: Annotated[str, Field(min_length=1, max_length=200)]
    kind: Literal["plan", "approval", "policy"] | None = None
    approved: Annotated[bool, Field(strict=True)]
    comment: str | None = None


def _runtime(request: Request) -> Runtime:
    runtime: Runtime = request.app.state.runtime
    return runtime


Who = Annotated[Caller, Depends(require_gateway)]
# The handlers ask for the runner themselves: a dependency that answers 503 would hide what is wrong with a request.
Service = Annotated[Runtime, Depends(_runtime)]


@router.post("/runs", status_code=201)
async def start(body: StartBody, caller: Who, service: Service) -> dict[str, str]:
    run_id = await service.runner.request(
        caller.user_id,
        RunRequest(
            project_id=str(body.project_id),
            workflow_id=str(body.workflow_id),
            harness=body.harness,
            story_id=str(body.story_id) if body.story_id else None,
            task_id=str(body.task_id) if body.task_id else None,
            prompt=body.prompt,
            model=body.model,
            client_id=body.client_id,
            purpose=body.purpose,
        ),
    )
    return {"runId": run_id}


@router.post("/runs/{run_id}/retry", status_code=201)
async def retry(run_id: UUID, body: RetryBody, caller: Who, service: Service) -> dict[str, str]:
    return {"runId": await service.runner.retry(caller.user_id, RetryRequest(str(run_id), **body.model_dump()))}


@router.post("/runs/{run_id}/claim", status_code=204)
async def claim(run_id: UUID, body: ClaimBody, service: Service) -> None:
    await service.runner.claim(str(run_id), body.client_id)


@router.post("/runs/{run_id}/cancel", status_code=204)
async def cancel(run_id: UUID, body: CancelBody, caller: Who, service: Service) -> None:
    await service.runner.cancel(caller.user_id, str(run_id), body.reason)


@router.post("/runs/{run_id}/approval", status_code=204)
async def approval(run_id: UUID, body: ApprovalBody, caller: Who, service: Service) -> None:
    await service.runner.decide(caller.user_id, str(run_id), body.step_id, body.approved, body.comment, body.kind)


@router.delete("/runs/{run_id}/evidence")
async def evidence_deleted(run_id: UUID, service: Service) -> dict[str, bool]:
    return {"deleted": await delete_evidence(service.runner.engine, str(run_id))}
