// Tells those who lead a project that a run waits for them because of a rule (#183).
import { PendingApprovalSchema, type ProjectRole } from '@adlc/contracts'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { notifications, projectMembers, runs, users } from '../db/schema.js'
import { notify } from '../notifications/service.js'

const LEADING: ProjectRole[] = ['owner', 'lead']

/**
 * Call it when the orchestrator says that a run waits. A question about a rule of the project goes to its leads and
 * owners, but not to the person who started the run: they see it where they started it. Being told twice of the same
 * question sends nothing again.
 */
export async function notifyWaiting(db: Db, project: { id: string; key: string }, runId: string): Promise<void> {
  await db.transaction(async (tx) => {
    // Locked, so that two reports of one question do not both find that nobody was told.
    const [run] = await tx.select().from(runs).where(eq(runs.id, runId)).for('no key update')
    const { data: asked } = PendingApprovalSchema.safeParse(run?.pendingApproval)
    if (run?.status !== 'awaiting_approval' || asked?.kind !== 'policy' || asked.answeredBy === 'starter') return
    const data = { projectKey: project.key, runId, stepId: asked.stepId, workflowName: run.workflowName }
    const members = await tx
      .select({ id: users.id })
      .from(projectMembers)
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(
        and(eq(projectMembers.projectId, project.id), inArray(projectMembers.role, LEADING), isNull(users.deletedAt)),
      )
    const people = members.map(({ id }) => id).filter((id) => id !== run.userId)
    if (people.length === 0) return
    const [told] = await tx
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          inArray(notifications.userId, people),
          eq(notifications.kind, 'run.waiting'),
          sql`${notifications.data} @> ${JSON.stringify({ runId, stepId: asked.stepId })}::jsonb`,
        ),
      )
      .limit(1)
    if (told) return
    for (const id of people) await notify(tx, id, { kind: 'run.waiting', data })
  })
}
