// Permission checks for services (ADR 0010). A service that changes something calls these itself, before it writes, so
// it is safe whichever route, job or assistant calls it.
import { actorFor, can, type Actor, type Me, type Permission, type Target } from '@adlc/contracts'
import { and, eq, isNull, type SQL } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { projectMembers, projects } from '../db/schema.js'
import { forbidden, notFound } from '../errors.js'

export interface ProjectAccess {
  project: typeof projects.$inferSelect
  /** The caller, with their role in this project. */
  actor: Actor
}

/**
 * A project of the caller's organization, and the caller's role in it. Null when the caller may not see it. Archived
 * projects are left out unless asked for.
 */
async function findProjectAccess(
  db: Pick<Db, 'select'>,
  me: Me,
  isProject: SQL,
  { archived = false } = {},
): Promise<ProjectAccess | null> {
  const [found] = await db
    .select({ project: projects, role: projectMembers.role })
    .from(projects)
    .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, me.user.id)))
    .where(and(eq(projects.orgId, me.organization.id), isProject, archived ? undefined : isNull(projects.archivedAt)))
  const actor = actorFor(me.user, found?.role)
  return found && can(actor, 'project.view') ? { project: found.project, actor } : null
}

/**
 * An active project by its key, and the caller's role in it. A project the caller may not see is not found, the same as
 * one that does not exist, so nobody can find out which keys are in use. Pass a transaction to read the role in the same
 * one as the change.
 */
export async function loadProjectAccess(db: Pick<Db, 'select'>, me: Me, key: string): Promise<ProjectAccess> {
  const access = await findProjectAccess(db, me, eq(projects.key, key.toUpperCase()))
  if (!access) throw notFound('There is no such project.')
  return access
}

/** The same by id. Null when it is archived or the caller may not see it. */
export const findProjectById = (db: Pick<Db, 'select'>, me: Me, projectId: string): Promise<ProjectAccess | null> =>
  findProjectAccess(db, me, eq(projects.id, projectId))

/** Whether the caller may hear about a project now. Archived ones count, so that people learn of the archiving. */
export async function canViewProject(db: Pick<Db, 'select'>, me: Me, projectId: string): Promise<boolean> {
  return (await findProjectAccess(db, me, eq(projects.id, projectId), { archived: true })) !== null
}

/** Throws a 403 unless the actor has the permission. */
export function assertCan(actor: Actor, permission: Permission, target?: Target): void {
  if (!can(actor, permission, target)) throw forbidden()
}
