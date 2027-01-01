"""What a VS Code window asks for, through the gateway: say that it is there, take a step, hand in its result, and tell
what its coding agent did."""

from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import Depends, Path, Request
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from app.environments.check import environment_checked
from app.harness.assignments import next_assignment, submit
from app.harness.windows import heartbeat, sign_off
from app.runs.evidence import Content, Evidence, add_evidence, save_changes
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
    features: Annotated[list[HarnessId], Field(max_length=20)] = []


class NextBody(_Body):
    client_id: ClientId
    harness: HarnessId


class SkillUse(_Body):
    slug: Annotated[str, Field(max_length=100, pattern=r"^[a-z0-9][a-z0-9-]*$")]
    evidence: Literal["observed", "declared"]


RepoPath = Annotated[str, Field(min_length=1, max_length=1_000)]
Digest = Annotated[str, Field(min_length=1, max_length=128)]


class CheckedFile(_Body):
    path: RepoPath
    old_path: RepoPath | None
    digest: Digest


class ScanFinding(_Body):
    path: RepoPath | None
    line: Annotated[int, Field(ge=1, strict=True)] | None
    kind: Annotated[str, Field(min_length=1, max_length=100)] | None
    text: Annotated[str, Field(max_length=500)] | None
    fingerprint: Annotated[str, Field(max_length=128)] | None


class Scan(_Body):
    scan: Literal["secrets", "dependencies", "risky_changes"]
    problem: Annotated[str, Field(min_length=1, max_length=500)] | None
    findings: Annotated[list[ScanFinding], Field(max_length=200)]
    count: Count


class Action(_Body):
    rule_id: UUID
    how: Literal["prevented", "detected"]
    path: RepoPath | None
    count: Annotated[int, Field(ge=1, strict=True)]


class ChecksBody(_Body):
    """RunChecksSchema in packages/contracts/src/policies.ts."""

    files: Annotated[list[CheckedFile], Field(max_length=5_000)]
    file_count: Count
    scans: Annotated[list[Scan], Field(max_length=3)]
    actions: Annotated[list[Action], Field(max_length=100)]
    commands_seen: Annotated[bool, Field(strict=True)]


class ResultBody(_Body):
    client_id: ClientId
    plan: Text | None = None
    output: Text | None = None
    model: Annotated[str, Field(min_length=1, max_length=120)] | None = None
    skills_used: Annotated[list[SkillUse], Field(max_length=100)] | None = None
    changed_files: Annotated[list[Annotated[str, Field(max_length=1_000)]], Field(max_length=2_000)] | None = None
    tree_hash: Annotated[str, Field(pattern=r"^[0-9a-f]{40,64}$")] | None = None
    tool_calls: Count | None = None
    tokens_in: Count | None = None
    tokens_out: Count | None = None
    checks: ChecksBody | None = None
    error: Annotated[str, Field(min_length=1, max_length=2_000)] | None = None


Short = Annotated[str, Field(max_length=20_000)]


class ContentBody(_Body):
    kind: Annotated[str, Field(pattern=r"^[a-z]{1,40}$")]
    text: Text
    truncated: Annotated[bool, Field(strict=True)]


class EvidenceItem(_Body):
    id: UUID
    at: AwareDatetime
    type: Annotated[str, Field(pattern=r"^[a-z]{1,40}(\.[a-z]{1,40})?$")]
    step_id: Short | None = None
    agent_name: Short | None = None
    tool: Short | None = None
    path: Short | None = None
    summary: Short | None = None
    data: dict[str, Any] = {}
    content: ContentBody | None = None


class EvidenceBody(_Body):
    """What the gateway makes of EvidenceBatchSchema in packages/contracts/src/evidence.ts."""

    client_id: ClientId
    keep_days: Annotated[int, Field(ge=1, le=90, strict=True)]
    events: Annotated[list[EvidenceItem], Field(min_length=1, max_length=200)]


Sha = Annotated[str, Field(pattern=r"^[0-9a-f]{40,64}$")]


class ChangesBody(_Body):
    """What the gateway makes of ReportChangesInputSchema in packages/contracts/src/evidence.ts."""

    client_id: ClientId
    keep_days: Annotated[int, Field(ge=1, le=90, strict=True)]
    branch: Short | None
    base_sha: Sha | None
    head_sha: Sha | None
    files: Annotated[list[dict[str, Any]], Field(max_length=2_000)]
    files_truncated: Annotated[bool, Field(strict=True)]
    additions: Count
    deletions: Count
    commits: Annotated[list[dict[str, Any]], Field(max_length=100)]
    patch: Annotated[str, Field(max_length=1_000_000)] | None
    patch_truncated: Annotated[bool, Field(strict=True)]


def _runtime(request: Request) -> Runtime:
    runtime: Runtime = request.app.state.runtime
    return runtime


Who = Annotated[Caller, Depends(require_gateway)]
Service = Annotated[Runtime, Depends(_runtime)]


@router.put("/harness-windows/{client_id}", status_code=204)
async def window(client_id: WindowPath, body: WindowBody, caller: Who, service: Service) -> None:
    async with service.runner.engine.begin() as connection:
        await heartbeat(connection, caller.user_id, client_id, body.harnesses, body.features)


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
    given = body.model_dump(by_alias=True, exclude={"client_id", "checks"}, exclude_none=True)
    if body.checks:
        # As it came: what is null in it was looked for and not found.
        given["checks"] = body.checks.model_dump(mode="json", by_alias=True)
    await submit(service.runner, caller.user_id, str(run_id), str(assignment_id), body.client_id, given)


class CheckBody(_Body):
    client_id: ClientId
    check_id: UUID


@router.post("/runs/{run_id}/environment-check", status_code=204)
async def environment(run_id: UUID, body: CheckBody, caller: Who, service: Service) -> None:
    await environment_checked(service.runner, caller.user_id, str(run_id), str(body.check_id), body.client_id)


@router.post("/runs/{run_id}/evidence")
async def evidence(run_id: UUID, body: EvidenceBody, caller: Who, service: Service) -> dict[str, int]:
    items = [
        Evidence(
            id=str(item.id),
            at=item.at,
            type=item.type,
            step_id=item.step_id,
            agent_name=item.agent_name,
            tool=item.tool,
            path=item.path,
            summary=item.summary,
            data=item.data,
            content=Content(**item.content.model_dump()) if item.content else None,
        )
        for item in body.events
    ]
    engine = service.runner.engine
    return {"added": await add_evidence(engine, caller.user_id, str(run_id), body.client_id, body.keep_days, items)}


@router.put("/runs/{run_id}/changes", status_code=204)
async def changes(run_id: UUID, body: ChangesBody, caller: Who, service: Service) -> None:
    given = body.model_dump(exclude={"client_id", "keep_days"})
    await save_changes(service.runner.engine, caller.user_id, str(run_id), body.client_id, body.keep_days, given)
