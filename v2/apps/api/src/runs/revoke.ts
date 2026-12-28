// Cancels the runs of a person who lost access (ADR 0006, Losing access; #134). The API already checks access again for
// every step and result, so such a run cannot go on. This ends it too, so that it does not stay open and the coding
// agent in their VS Code is told to stop.
//
// It runs after the change of access is committed, and reads the access again from the database: it cancels only the
// runs that the person could no longer drive. It is best effort. A run that ended meanwhile, or an orchestrator that
// cannot be reached, does not undo the change of access.
import { actorFor, can } from '@adlc/contracts'
import { and, eq, inArray, notInArray } from 'drizzle-orm'
import { clientOf, recordAudit } from '../audit/record.js'
import type { Db } from '../db/client.js'
import { projectMembers, projects, runs, users } from '../db/schema.js'
import type { EventBus } from '../events/bus.js'
import type { OrchestratorClient } from '../orchestrator/client.js'
import type { Caller } from '../projects/service.js'
import { announceRun } from './announce.js'

/** Why the person lost access, for the audit log and the run. */
export type AccessLoss = 'member_removed' | 'project_role_changed' | 'org_role_changed' | 'account_deleted'

const REASONS: Record<AccessLoss, string> = {
  member_removed: 'The person who started it was removed from the project.',
  project_role_changed: 'The person who started it may no longer run workflows in this project.',
  org_role_changed: 'The person who started it may no longer run workflows in this project.',
  account_deleted: 'The account of the person who started it was deleted.',
}

const ENDED = ['completed', 'failed', 'cancelled', 'expired'] as const

export interface RevokeDeps {
  db: Db
  bus?: EventBus | undefined
  /** Null when the API runs without one: nothing can be cancelled then, and the access checks still stop the runs. */
  orchestrator: OrchestratorClient | null | undefined
}

/**
 * Cancels the open runs of `userId` that they may no longer drive, in the given projects or in all of them. Returns the
 * ids of the runs it cancelled.
 */
export async function cancelRunsWithoutAccess(
  { db, bus, orchestrator }: RevokeDeps,
  caller: Caller,
  userId: string,
  loss: AccessLoss,
  projectIds: string[] | 'all' = 'all',
): Promise<string[]> {
  if (!orchestrator || (projectIds !== 'all' && projectIds.length === 0)) return []
  const open = await db
    .select({ run: { id: runs.id }, project: projects, role: projectMembers.role })
    .from(runs)
    .innerJoin(projects, eq(projects.id, runs.projectId))
    .leftJoin(projectMembers, and(eq(projectMembers.projectId, runs.projectId), eq(projectMembers.userId, userId)))
    .where(
      and(
        eq(runs.userId, userId),
        eq(runs.driver, 'orchestrator'),
        notInArray(runs.status, [...ENDED]),
        projectIds === 'all' ? undefined : inArray(runs.projectId, projectIds),
      ),
    )
  if (open.length === 0) return []
  const [user] = await db.select().from(users).where(eq(users.id, userId))

  const cancelled: string[] = []
  for (const { run, project, role } of open) {
    // The same check as for a step of one's own run (runs/service.ts, ownRun).
    const keeps =
      user !== undefined && user.deletedAt === null && can(actorFor(user, role), 'run.start', { ownerId: userId })
    if (keeps) continue
    try {
      await orchestrator.runAction(caller.me.user.id, run.id, 'cancel', { reason: REASONS[loss] })
    } catch {
      // It ended meanwhile, or the orchestrator is away. The access checks still hold, and the sweeper ends what waits.
      continue
    }
    await recordAudit(db, {
      orgId: project.orgId,
      projectId: project.id,
      actorId: caller.me.user.id,
      client: clientOf(caller),
      action: 'run.cancelled',
      targetType: 'run',
      targetId: run.id,
      after: { reason: loss, startedBy: userId, authMethod: caller.authMethod },
    })
    announceRun(bus, project, run.id, 'cancelled', caller.me.user.id)
    cancelled.push(run.id)
  }
  return cancelled
}
