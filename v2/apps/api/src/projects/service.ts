// Projects: read one, and change its name and description. #20 adds the rest.
import type { AuditClient, Me, ProjectDetails, UpdateProjectInput } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { assertCan, loadProjectAccess, type ProjectAccess } from '../auth/access.js'
import type { AuthMethod } from '../auth/tokens.js'
import type { Db } from '../db/client.js'
import { auditLog, projects } from '../db/schema.js'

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

export function updateProject(
  db: Db,
  { me, authMethod }: { me: Me; authMethod: AuthMethod },
  key: string,
  input: UpdateProjectInput,
): Promise<ProjectDetails> {
  return db.transaction(async (tx) => {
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
    const client: AuditClient = authMethod === 'token' ? 'api' : 'web'
    await tx.insert(auditLog).values({
      orgId: project!.orgId,
      projectId: id,
      actorId: me.user.id,
      action: 'project.updated',
      targetType: 'project',
      targetId: id,
      before: valuesOf(current!),
      after: { ...valuesOf(project!), authMethod },
      client,
    })
    return toDetails({ ...access, project: project! })
  })
}
