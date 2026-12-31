"""What the gateway asks for: create and edit agents, skills and workflows, and turn an agent on or off.

A create answers the id; the gateway reads the entry itself. Every change is committed before the answer.
"""

from typing import Annotated
from uuid import UUID

from fastapi import Depends

from app.catalog import imports, service
from app.catalog.models import (
    CreateAgent,
    CreateSkill,
    CreateWorkflow,
    ImportCatalog,
    SetEnabled,
    UpdateAgent,
    UpdateSkill,
    UpdateWorkflow,
)
from app.db.engine import get_engine
from app.db.tables import agents, skills
from app.security import Caller, gateway_router, require_gateway, service_router

router = gateway_router()
# A sync of a repository has no user when GitHub started it.
import_router = service_router()

Who = Annotated[Caller, Depends(require_gateway)]


@router.post("/catalog/agents", status_code=201)
async def create_agent(body: CreateAgent, caller: Who) -> dict[str, str]:
    return {"id": await service.create_entry(get_engine(), caller.user_id, agents, body)}


@router.patch("/catalog/agents/{agent_id}", status_code=204)
async def update_agent(agent_id: UUID, body: UpdateAgent, caller: Who) -> None:
    await service.update_entry(get_engine(), caller.user_id, agents, str(agent_id), body)


@router.put("/catalog/agents/{agent_id}/enabled", status_code=204)
async def set_agent_enabled(agent_id: UUID, body: SetEnabled, caller: Who) -> None:
    await service.set_agent_enabled(get_engine(), caller.user_id, str(agent_id), body)


@router.post("/catalog/skills", status_code=201)
async def create_skill(body: CreateSkill, caller: Who) -> dict[str, str]:
    return {"id": await service.create_entry(get_engine(), caller.user_id, skills, body)}


@router.patch("/catalog/skills/{skill_id}", status_code=204)
async def update_skill(skill_id: UUID, body: UpdateSkill, caller: Who) -> None:
    await service.update_entry(get_engine(), caller.user_id, skills, str(skill_id), body)


@router.post("/catalog/workflows", status_code=201)
async def create_workflow(body: CreateWorkflow, caller: Who) -> dict[str, str]:
    return {"id": await service.create_workflow(get_engine(), caller.user_id, body)}


@router.patch("/catalog/workflows/{workflow_id}", status_code=204)
async def update_workflow(workflow_id: UUID, body: UpdateWorkflow, caller: Who) -> None:
    await service.update_workflow(get_engine(), caller.user_id, str(workflow_id), body)


@import_router.post("/catalog/import")
async def import_catalog(body: ImportCatalog) -> dict[str, int]:
    return await imports.import_repository(get_engine(), body)
