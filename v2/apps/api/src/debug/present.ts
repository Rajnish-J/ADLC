// Rows of the debug tables, in the shapes of the contracts.
import type { DebugSession, Diagnosis, TestCase, TestRun } from '@adlc/contracts'
import type { debugSessions, diagnoses, testResults, testRuns } from '../db/schema.js'

const iso = (date: Date) => date.toISOString()
const isoOrNull = (date: Date | null) => date?.toISOString() ?? null

export function toTestRun(row: typeof testRuns.$inferSelect): TestRun {
  const { createdAt, expiresAt, ...run } = row
  void [createdAt, expiresAt] // Only the platform needs them.
  return { ...run, startedAt: iso(row.startedAt), finishedAt: iso(row.finishedAt) }
}

/** @param canReadOutput Without it, the error and the stack are left out. */
export const toTestCase = (row: typeof testResults.$inferSelect, canReadOutput: boolean): TestCase => ({
  ...row,
  ...(canReadOutput ? {} : { error: null, stack: null }),
})

export const toSession = (row: typeof debugSessions.$inferSelect): DebugSession => ({
  ...row,
  closedAt: isoOrNull(row.closedAt),
  createdAt: iso(row.createdAt),
  updatedAt: iso(row.updatedAt),
})

export function toDiagnosis(row: typeof diagnoses.$inferSelect): Diagnosis {
  const { tokensIn, tokensOut, expiresAt, ...diagnosis } = row
  void [tokensIn, tokensOut, expiresAt]
  return { ...diagnosis, ratedAt: isoOrNull(row.ratedAt), createdAt: iso(row.createdAt) }
}
