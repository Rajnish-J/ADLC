// Thumbs up or down on a run, with a comment. Everybody in the project can say what they think, and change only that.
import type { RateRunInputSchema, RunOpinions } from '@adlc/contracts'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import { runFeedback } from '../db/schema.js'
import { auditEntry, type Caller } from '../projects/service.js'
import { announceRun } from './announce.js'
import { opinionsOn } from './opinions.js'
import { findRun, type RunDeps } from './service.js'

type Deps = Pick<RunDeps, 'db' | 'bus'>

async function findRated({ db }: Deps, caller: Caller, key: string, runId: string) {
  const access = await loadProjectAccess(db, caller.me, key)
  assertCan(access.actor, 'project.view')
  return { access, run: await findRun(db, access, runId), userId: caller.me.user.id }
}

export async function rateRun(
  deps: Deps,
  caller: Caller,
  key: string,
  runId: string,
  { rating, comment }: z.output<typeof RateRunInputSchema>,
): Promise<RunOpinions> {
  const { access, run, userId } = await findRated(deps, caller, key, runId)
  const opinions = await deps.db.transaction(async (tx) => {
    const said = { rating, comment }
    await tx
      .insert(runFeedback)
      .values({ runId: run.id, userId, ...said })
      .onConflictDoUpdate({ target: [runFeedback.runId, runFeedback.userId], set: { ...said, updatedAt: new Date() } })
    // The comment stays out: the audit log can never be edited, and people type anything into it.
    const entry = { action: 'run.rated', targetType: 'run', targetId: run.id, before: null, after: { rating } }
    await recordAudit(tx, auditEntry(caller, access.project, entry))
    return opinionsOn(tx, run.id, userId)
  })
  announceRun(deps.bus, access.project, run.id, 'rated', userId)
  return opinions
}

/** Takes back what the person said. When there was nothing, nothing changes. */
export async function unrateRun(deps: Deps, caller: Caller, key: string, runId: string): Promise<void> {
  const { access, run, userId } = await findRated(deps, caller, key, runId)
  const isGone = await deps.db.transaction(async (tx) => {
    const [gone] = await tx
      .delete(runFeedback)
      .where(and(eq(runFeedback.runId, run.id), eq(runFeedback.userId, userId)))
      .returning({ rating: runFeedback.rating })
    if (!gone) return false
    const entry = { action: 'run.unrated', targetType: 'run', targetId: run.id, before: gone, after: null }
    await recordAudit(tx, auditEntry(caller, access.project, entry))
    return true
  })
  if (isGone) announceRun(deps.bus, access.project, run.id, 'rated', userId)
}
