// Projects: read one, and change its name and description. #20 adds the rest.
import type { Me, ProjectDetails, UpdateProjectInput } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { clientOf, recordAudit, type RequestOrigin } from '../audit/record.js'
import { assertCan, loadProjectAccess, type ProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { projects } from '../db/schema.js'
import type { EventBus } from '../events/bus.js'

const toDetails = ({ project, actor }: ProjectAccess): ProjectDetails => ({
  project: {
    id: project.id,
    key: project.key,
    name: project.name,
    description: project.description,
    settings: project.settings,
    archivedAt: project.archivedAt?.toISOString() ?? null,
    createdAt: project.createdAt.toISOString(),
  },
  role: actor.projectRole,
})

export async function getProject(db: Db, me: Me, key: string): Promise<ProjectDetails> {
  return toDetails(await loadProjectAccess(db, me, key))
}

/** With a bus, tells open clients about the change once it is saved. */
export async function updateProject(
  db: Db,
  { me, ...origin }: { me: Me } & RequestOrigin,
  key: string,
  input: UpdateProjectInput,
  bus?: EventBus,
): Promise<ProjectDetails> {
  let changed: typeof projects.$inferSelect | undefined
  const details = await db.transaction(async (tx) => {
    const access = await loadProjectAccess(tx, me, key)
    assertCan(access.actor, 'project.update')

    // Locked, so that the audit entry holds the values this change replaced.
    const { id } = access.project
    const [current] = await tx.select().from(projects).where(eq(projects.id, id)).for('update')
    const fields = (['name', 'description'] as const).filter(
      (field) => input[field] !== undefined && input[field] !== current![field],
    )
    if (fields.length === 0) return toDetails({ ...access, project: current! })

    const [project] = await tx.update(projects).set(input).where(eq(projects.id, id)).returning()
    const valuesOf = (row: typeof projects.$inferSelect) =>
      Object.fromEntries(fields.map((field) => [field, row[field]]))
    await recordAudit(tx, {
      orgId: project!.orgId,
      projectId: id,
      actorId: me.user.id,
      action: 'project.updated',
      targetType: 'project',
      targetId: id,
      before: valuesOf(current!),
      after: { ...valuesOf(project!), authMethod: origin.authMethod },
      client: clientOf(origin),
    })
    changed = project
    return toDetails({ ...access, project: project! })
  })
  if (changed) {
    const event = { type: 'project.changed', projectKey: changed.key, action: 'updated', actorId: me.user.id } as const
    bus?.publish({ orgId: changed.orgId, projectId: changed.id, event })
  }
  return details
}
