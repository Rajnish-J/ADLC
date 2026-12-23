// Permission checks for services (ADR 0010). A service that changes something calls these itself, before it writes, so
// it is safe whichever route, job or assistant calls it.
import { actorFor, can, type Actor, type Me, type Permission, type Target } from '@adlc/contracts'
import { and, eq, isNull } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { projectMembers, projects } from '../db/schema.js'
import { forbidden, notFound } from '../errors.js'

export interface ProjectAccess {
  project: typeof projects.$inferSelect
  /** The caller, with their role in this project. */
  actor: Actor
}

/**
 * An active project by its key, and the caller's role in it. A project the caller may not see is not found, the same as
 * one that does not exist, so nobody can find out which keys are in use. Pass a transaction to read the role in the same
 * one as the change.
 */
export async function loadProjectAccess(db: Pick<Db, 'select'>, me: Me, key: string): Promise<ProjectAccess> {
  const [found] = await db
    .select({ project: projects, role: projectMembers.role })
    .from(projects)
    .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, me.user.id)))
    .where(
      and(eq(projects.orgId, me.organization.id), eq(projects.key, key.toUpperCase()), isNull(projects.archivedAt)),
    )
  const actor = actorFor(me.user, found?.role)
  if (!found || !can(actor, 'project.view')) throw notFound('There is no such project.')
  return { project: found.project, actor }
}

/** Throws a 403 unless the actor has the permission. */
export function assertCan(actor: Actor, permission: Permission, target?: Target): void {
  if (!can(actor, permission, target)) throw forbidden()
}
