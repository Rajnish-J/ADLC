"""What a VS Code window asks for, through the gateway: say that it is there, take a step, and hand in its result."""

from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import Depends, Path, Request
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from app.harness.assignments import next_assignment, submit
from app.harness.windows import heartbeat, sign_off
from app.runs.runtime import Runtime
from app.security import Caller, gateway_router, require_gateway

router = gateway_router()

CLIENT_ID = r"^[A-Za-z0-9_-]{8,64}$"
ClientId = Annotated[str, Field(pattern=CLIENT_ID)]
WindowPath = Annotated[str, Path(pattern=CLIENT_ID)]
HarnessId = Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9-]{0,39}$")]
Count = Annotated[int, Field(ge=0, le=2**31 - 1, strict=True)]
Text = Annotated[str, Field(max_length=200_000)]


class _Body(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, extra="forbid")


class WindowBody(_Body):
    harnesses: Annotated[list[HarnessId], Field(min_length=1, max_length=20)]


class NextBody(_Body):
    client_id: ClientId
    harness: HarnessId


class SkillUse(_Body):
    slug: Annotated[str, Field(max_length=100, pattern=r"^[a-z0-9][a-z0-9-]*$")]
    evidence: Literal["observed", "declared"]


class ResultBody(_Body):
    client_id: ClientId
    plan: Text | None = None
    output: Text | None = None
    model: Annotated[str, Field(min_length=1, max_length=120)] | None = None
    skills_used: Annotated[list[SkillUse], Field(max_length=100)] | None = None
    changed_files: Annotated[list[Annotated[str, Field(max_length=1_000)]], Field(max_length=2_000)] | None = None
    tool_calls: Count | None = None
    tokens_in: Count | None = None
    tokens_out: Count | None = None
    error: Annotated[str, Field(min_length=1, max_length=2_000)] | None = None


def _runtime(request: Request) -> Runtime:
    runtime: Runtime = request.app.state.runtime
    return runtime


Who = Annotated[Caller, Depends(require_gateway)]
Service = Annotated[Runtime, Depends(_runtime)]


@router.put("/harness-windows/{client_id}", status_code=204)
async def window(client_id: WindowPath, body: WindowBody, caller: Who, service: Service) -> None:
    async with service.runner.engine.begin() as connection:
        await heartbeat(connection, caller.user_id, client_id, body.harnesses)


@router.delete("/harness-windows/{client_id}", status_code=204)
async def window_closed(client_id: WindowPath, caller: Who, service: Service) -> None:
    async with service.runner.engine.begin() as connection:
        await sign_off(connection, caller.user_id, client_id)


@router.post("/runs/{run_id}/next")
async def next_step(run_id: UUID, body: NextBody, caller: Who, service: Service) -> dict[str, Any]:
    engine = service.runner.engine
    return await next_assignment(engine, caller.user_id, str(run_id), body.client_id, body.harness)


@router.post("/runs/{run_id}/assignments/{assignment_id}/submit", status_code=204)
async def result(run_id: UUID, assignment_id: UUID, body: ResultBody, caller: Who, service: Service) -> None:
    given = body.model_dump(by_alias=True, exclude={"client_id"}, exclude_none=True)
    await submit(service.runner, caller.user_id, str(run_id), str(assignment_id), body.client_id, given)
