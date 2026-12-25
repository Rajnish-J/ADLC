"""The permission check of a catalog change. The gateway has checked already; this service checks again, in the
transaction of the change, with the role that is in the database then (apps/api/src/auth/access.ts does the same).
"""

from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncConnection

from app.db.tables import project_members, projects, users
from app.errors import HttpError, not_found
from app.rbac import Actor, can


async def require_permission(
    connection: AsyncConnection, user_id: str, project_id: str, permission: str, *, lock: bool = False
) -> None:
    """Refuses unless the user has the permission in the project. A project they may not see is not found, the same as
    one that does not exist. With `lock`, other changes that lock it wait until the transaction ends.
    """
    membership = and_(project_members.c.project_id == projects.c.id, project_members.c.user_id == users.c.id)
    query = (
        select(users.c.org_role, project_members.c.role)
        .select_from(users.join(projects, projects.c.org_id == users.c.org_id).outerjoin(project_members, membership))
        .where(users.c.id == user_id, projects.c.id == project_id, projects.c.archived_at.is_(None))
    )
    if lock:
        # "No key update", so that rows which refer to the project can still be added.
        query = query.with_for_update(of=projects, key_share=True)
    found = (await connection.execute(query)).one_or_none()
    actor = None if found is None else Actor(user_id, found.org_role, found.role)
    if actor is None or not can(actor, "project.view"):
        raise not_found("There is no such project.")
    if not can(actor, permission):
        raise HttpError(403, "forbidden", "You do not have permission to do that.")
