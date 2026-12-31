"""Changes to agents, skills and workflows. Each one is a transaction that checks the permission first.

The gateway records the audit entry once a change is accepted (apps/api/src/catalog/service.ts), so none is written
here. docs/dev/catalog-endpoints describes the contract.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from pydantic import ValidationError
from sqlalchemy import RowMapping, Table, func, insert, or_, select, update
from sqlalchemy.dialects.postgresql import insert as upsert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from app.catalog.access import require_permission
from app.catalog.models import CreateSkill, CreateWorkflow, SetEnabled, UpdateSkill, UpdateWorkflow
from app.db.tables import agents, project_agents, workflows
from app.errors import HttpError, conflict, not_found
from app.workflows.spec import WorkflowSpec, parse_spec
from app.workflows.validate import validate_workflow

UNIQUE_VIOLATION = "23505"


def _visible(table: Table, project_id: str) -> Any:
    """What ships with the platform, and what the project's own."""
    return or_(table.c.project_id.is_(None), table.c.project_id == project_id)


async def _find(connection: AsyncConnection, table: Table, project_id: str, id: str, what: str) -> RowMapping:
    """An entry the project sees. It stays locked until the transaction ends."""
    query = select(table).where(table.c.id == id, _visible(table, project_id)).with_for_update()
    entry = (await connection.execute(query)).mappings().one_or_none()
    if entry is None:
        raise not_found(f"There is no such {what}.")
    return entry


def _require_editable(editable: bool) -> None:
    """Built-in entries ship with the platform, and repository entries are edited in their repository."""
    if not editable:
        raise HttpError(403, "forbidden", "Only entries created in the platform can be edited here.")


# Agents and skills


@asynccontextmanager
async def _unused_slug(slug: str) -> AsyncIterator[None]:
    try:
        yield
    except IntegrityError as error:
        if getattr(error.orig, "sqlstate", None) != UNIQUE_VIOLATION:
            raise
        raise conflict("slug_taken", f'The project already has an entry "{slug}". Choose another slug.') from None


async def create_entry(engine: AsyncEngine, user_id: str, table: Table, body: CreateSkill) -> str:
    """A platform agent or skill of the project. A new agent is on for it."""
    project_id = str(body.project_id)
    async with _unused_slug(body.slug), engine.begin() as connection:
        await require_permission(connection, user_id, project_id, "agent.configure")
        values = {**body.model_dump(exclude={"project_id"}), "project_id": project_id, "source": "platform"}
        id: str = (await connection.execute(insert(table).values(values).returning(table.c.id))).scalar_one()
        if table is agents:
            await connection.execute(insert(project_agents).values(project_id=project_id, agent_id=id))
    return id


async def update_entry(engine: AsyncEngine, user_id: str, table: Table, id: str, body: UpdateSkill) -> None:
    project_id = str(body.project_id)
    what = "agent" if table is agents else "skill"
    async with engine.begin() as connection:
        await require_permission(connection, user_id, project_id, "agent.configure")
        entry = await _find(connection, table, project_id, id, what)
        _require_editable(entry["source"] == "platform")
        await connection.execute(update(table).where(table.c.id == id).values(body.changes()))


async def set_agent_enabled(engine: AsyncEngine, user_id: str, id: str, body: SetEnabled) -> None:
    """Any agent the project sees can be turned on or off for it."""
    project_id = str(body.project_id)
    async with engine.begin() as connection:
        await require_permission(connection, user_id, project_id, "agent.configure")
        await _find(connection, agents, project_id, id, "agent")
        row = upsert(project_agents).values(project_id=project_id, agent_id=id, enabled=body.enabled)
        await connection.execute(
            row.on_conflict_do_update(
                index_elements=["project_id", "agent_id"], set_={"enabled": body.enabled, "updated_at": func.now()}
            )
        )


# Workflows


async def _check_spec(connection: AsyncConnection, project_id: str, raw: dict[str, Any]) -> WorkflowSpec:
    """A workflow may be saved with problems, because its author may not be done. But its shape must be right, and it
    may only name agents the project sees. Whether they are on is checked when a run starts.
    """
    try:
        spec = parse_spec(raw)
    except ValidationError as error:
        details = [
            {"code": "bad_spec", "message": f"{'.'.join(map(str, item['loc']))}: {item['msg']}", "nodeId": None}
            for item in error.errors()
        ]
        raise _invalid(details) from None
    slugs = set((await connection.execute(select(agents.c.slug).where(_visible(agents, project_id)))).scalars())
    unknown = [
        {"code": problem.code, "message": problem.message, "nodeId": problem.node_id}
        for problem in validate_workflow(spec, slugs)
        if problem.code == "unknown_agent"
    ]
    if unknown:
        raise _invalid(unknown)
    return spec


def _invalid(problems: list[dict[str, Any]]) -> HttpError:
    return conflict("invalid_workflow", "This workflow cannot be saved. Fix its problems first.", problems)


async def create_workflow(engine: AsyncEngine, user_id: str, body: CreateWorkflow) -> str:
    project_id = str(body.project_id)
    async with engine.begin() as connection:
        await require_permission(connection, user_id, project_id, "workflow.edit")
        spec = await _check_spec(connection, project_id, body.spec)
        values = {"project_id": project_id, "name": spec.name, "description": spec.description, "spec": body.spec}
        id: str = (await connection.execute(insert(workflows).values(values).returning(workflows.c.id))).scalar_one()
    return id


async def update_workflow(engine: AsyncEngine, user_id: str, id: str, body: UpdateWorkflow) -> None:
    project_id = str(body.project_id)
    async with engine.begin() as connection:
        # Locked, so that two changes of the default do not meet.
        await require_permission(connection, user_id, project_id, "workflow.edit", lock=True)
        workflow = await _find(connection, workflows, project_id, id, "workflow")
        _require_editable(workflow["project_id"] is not None)
        if workflow["version"] != body.version:
            raise conflict("version_conflict", "This changed since you loaded it. Reload and try again.")
        values: dict[str, Any] = {"version": workflow["version"] + 1}
        if body.spec is not None:
            spec = await _check_spec(connection, project_id, body.spec)
            values |= {"name": spec.name, "description": spec.description, "spec": body.spec}
        if body.is_default:
            # First, because the database allows one default per project.
            old = update(workflows).where(
                workflows.c.project_id == project_id, workflows.c.is_default, workflows.c.id != id
            )
            await connection.execute(old.values(is_default=False))
            values["is_default"] = True
        await connection.execute(update(workflows).where(workflows.c.id == id).values(values))
