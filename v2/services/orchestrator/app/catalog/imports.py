"""Brings a project's repository agents and skills in line with what was found on its default branch.

The gateway reads and parses the files (apps/api/src/repos/catalogImport.ts) and sends every definition; this is the
only writer. It runs without a caller, because a push to GitHub starts it too, so it checks no permission: only the
shared token gets here (app/security.py).
"""

from collections.abc import Sequence
from typing import Any

from sqlalchemy import RowMapping, Table, delete, insert, select, update
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from app.catalog.models import ImportCatalog, ImportSkill
from app.db.tables import agents, project_agents, projects, skills, workflows
from app.errors import not_found

REMOVED_ISSUE = "Removed from the repository. Kept because a workflow still uses it."
MAX_SLUG = 100


async def import_repository(engine: AsyncEngine, body: ImportCatalog) -> dict[str, int]:
    project_id = str(body.project_id)
    async with engine.begin() as connection:
        # Locked, so that two imports of a project do not meet.
        lock = select(projects.c.id).where(projects.c.id == project_id).with_for_update(key_share=True)
        if (await connection.execute(lock)).first() is None:
            raise not_found("There is no such project.")
        used_agents, used_skills = await _used_by_workflows(connection, project_id)
        changes = {"added": 0, "updated": 0, "removed": 0}
        await _reconcile(connection, agents, body, body.agents, used_agents, changes)
        await _reconcile(connection, skills, body, body.skills, used_skills, changes)
    return {"agents": len(body.agents), "skills": len(body.skills), **changes}


async def _used_by_workflows(connection: AsyncConnection, project_id: str) -> tuple[set[str], set[str]]:
    """The slugs of the agents and skills the project's own workflows name."""
    query = select(workflows.c.spec).where(workflows.c.project_id == project_id)
    used_agents: set[str] = set()
    used_skills: set[str] = set()
    for spec in (await connection.execute(query)).scalars():
        for node in spec.get("nodes", []):
            data = node.get("data", {})
            if data.get("agentSlug"):
                used_agents.add(data["agentSlug"])
            used_skills.update(data.get("skills", []))
    return used_agents, used_skills


def _free_slug(wanted: str, reserved: set[str], taken: set[str]) -> str:
    """Built-in and platform entries keep their slugs, so that a workflow names one thing."""
    stem = f"repo-{wanted}"[:MAX_SLUG] if wanted in reserved else wanted
    slug, number = stem, 2
    while slug in taken or slug in reserved:
        suffix = f"-{number}"
        slug = f"{stem[: MAX_SLUG - len(suffix)]}{suffix}"
        number += 1
    return slug


async def _reconcile(
    connection: AsyncConnection,
    table: Table,
    body: ImportCatalog,
    entries: Sequence[ImportSkill],
    used: set[str],
    changes: dict[str, int],
) -> None:
    project_id = str(body.project_id)
    taken_elsewhere = select(table.c.slug).where(
        (table.c.project_id.is_(None)) | ((table.c.project_id == project_id) & (table.c.source != "repository"))
    )
    reserved = set((await connection.execute(taken_elsewhere)).scalars())
    query = select(table).where(table.c.project_id == project_id, table.c.source == "repository").with_for_update()
    existing: list[RowMapping] = list((await connection.execute(query)).mappings())
    # By slug and not by branch, so that a change of the default branch keeps who is switched on.
    by_slug = {row["slug"]: row for row in sorted(existing, key=lambda row: row["branch"] == body.branch)}

    taken: set[str] = set()
    matched: set[str] = set()
    for entry in entries:
        slug = _free_slug(entry.slug, reserved, taken)
        taken.add(slug)
        values: dict[str, Any] = {**entry.model_dump(exclude={"slug"}), "slug": slug, "branch": body.branch}
        current = by_slug.get(slug)
        if current is None:
            new = {**values, "project_id": project_id, "source": "repository"}
            id = (await connection.execute(insert(table).values(new).returning(table.c.id))).scalar_one()
            if table is agents:
                switch = {"project_id": project_id, "agent_id": id, "enabled": not entry.issues}
                await connection.execute(insert(project_agents).values(switch))
            changes["added"] += 1
            continue
        matched.add(current["id"])
        if any(current[name] != value for name, value in values.items()):
            await connection.execute(update(table).where(table.c.id == current["id"]).values(values))
            changes["updated"] += 1

    for row in existing:
        if row["id"] in matched:
            continue
        if row["slug"] in used and row["slug"] not in taken:
            if REMOVED_ISSUE in row["issues"]:
                continue
            issues = [*row["issues"], REMOVED_ISSUE]
            await connection.execute(update(table).where(table.c.id == row["id"]).values(issues=issues))
        else:
            await connection.execute(delete(table).where(table.c.id == row["id"]))
        changes["removed"] += 1
