// Reads the audit log of a project.
import type { AuditPage, AuditQuery, Me } from '@adlc/contracts'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { auditLog, users } from '../db/schema.js'

export async function listProjectAudit(db: Db, me: Me, key: string, query: AuditQuery): Promise<AuditPage> {
  const { project, actor } = await loadProjectAccess(db, me, key)
  assertCan(actor, 'audit.view')

  const inProject = eq(auditLog.projectId, project.id)
  // Entries of one transaction share a time, so the id decides between them. A cursor of another project finds nothing.
  const older =
    query.before === undefined
      ? undefined
      : sql`(${auditLog.createdAt}, ${auditLog.id}) < (select c.created_at, c.id from ${auditLog} c where c.id = ${query.before} and c.project_id = ${project.id})`
  const rows = await db
    .select()
    .from(auditLog)
    .where(
      and(
        inProject,
        older,
        query.action === undefined ? undefined : eq(auditLog.action, query.action),
        query.actorId === undefined ? undefined : eq(auditLog.actorId, query.actorId),
        query.targetType === undefined ? undefined : eq(auditLog.targetType, query.targetType),
      ),
    )
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    // One more than asked for, to know whether there is another page.
    .limit(query.limit + 1)

  const page = rows.slice(0, query.limit)
  const actorIds = [...new Set(page.flatMap(({ actorId }) => actorId ?? []))]
  const actors =
    actorIds.length === 0
      ? []
      : await db
          .select({ id: users.id, displayName: users.displayName })
          .from(users)
          .where(and(eq(users.orgId, project.orgId), inArray(users.id, actorIds)))
  return {
    entries: page.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
    actors,
    nextCursor: rows.length > page.length ? page.at(-1)!.id : null,
  }
}
