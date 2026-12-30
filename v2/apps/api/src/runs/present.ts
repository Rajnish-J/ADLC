// Rows of the run tables, in the shapes of the contracts.
import {
  StepContextSchema,
  type PolicyResult,
  type Run,
  type RunChanges,
  type RunEvaluation,
  type RunEvent,
  type RunStep,
  type StepContext,
} from '@adlc/contracts'
import type { policyResults, runChanges, runEvaluations, runEvents, runs, runSteps } from '../db/schema.js'

const iso = (date: Date) => date.toISOString()
const isoOrNull = (date: Date | null) => date?.toISOString() ?? null

export const toRun = (row: typeof runs.$inferSelect): Run => ({
  ...row,
  createdAt: iso(row.createdAt),
  claimedAt: isoOrNull(row.claimedAt),
  startedAt: isoOrNull(row.startedAt),
  finishedAt: isoOrNull(row.finishedAt),
  updatedAt: iso(row.updatedAt),
})

export function toStep({ agentVersion, ...row }: typeof runSteps.$inferSelect): RunStep {
  void agentVersion // Only the scorecards need it.
  return { ...row, startedAt: isoOrNull(row.startedAt), finishedAt: isoOrNull(row.finishedAt) }
}

export const toEvent = (row: typeof runEvents.$inferSelect): RunEvent => {
  const { evidenceId, ...event } = row
  void evidenceId // Only the sender needs it.
  return { ...event, at: iso(row.at) }
}

export const toEvaluation = (row: typeof runEvaluations.$inferSelect): RunEvaluation => ({
  ...row,
  createdAt: iso(row.createdAt),
})

export function toPolicyResult({ decidedBy, ...row }: typeof policyResults.$inferSelect): PolicyResult {
  void decidedBy // The audit log has the person.
  return { ...row, decidedAt: isoOrNull(row.decidedAt), createdAt: iso(row.createdAt) }
}

/** What each step got as its context, from its events in their order. A step that got it twice has the later one. */
export function toContexts(rows: Pick<typeof runEvents.$inferSelect, 'type' | 'stepId' | 'data'>[]): StepContext[] {
  const contexts = new Map<string, StepContext>()
  for (const { type, stepId, data } of rows) {
    const { purpose, packageId = null, pieces = 0, tokens = 0, changed = 0, reason = null } = data
    const missing = type === 'context.missing' ? reason : null
    const context = StepContextSchema.safeParse({ stepId, purpose, packageId, pieces, tokens, changed, missing }).data
    if (context) contexts.set(`${stepId} ${context.purpose}`, context)
  }
  return [...contexts.values()]
}

/** @param canReadOutput Whether the person may read content that was captured, which a patch is. */
export const toChanges = (row: typeof runChanges.$inferSelect, canReadOutput: boolean): RunChanges => ({
  ...row,
  patch: canReadOutput ? row.patch : null,
  patchExpiresAt: isoOrNull(row.patchExpiresAt),
  updatedAt: iso(row.updatedAt),
})
