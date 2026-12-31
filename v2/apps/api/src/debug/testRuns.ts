// Test runs, as the window that claimed the run sends them. The rules for evidence hold for their texts (ADR 0011): the
// gateway takes secrets out a second time and refuses what the project did not switch on. The orchestrator stores them,
// and looks for the cause when tests failed.
import {
  evidenceSettingsOf,
  TestRunSchema,
  type EvidenceSettings,
  type TestReport,
  type TestReportReceipt,
} from '@adlc/contracts'
import { redactText } from '@adlc/core'
import { eq } from 'drizzle-orm'
import { testRuns } from '../db/schema.js'
import { HttpError, notFound } from '../errors.js'
import type { Caller } from '../projects/service.js'
import { ownRun, required, type RunDeps } from '../runs/service.js'
import { toTestRun } from './present.js'

/** Without secrets. Undefined for a text that cannot be searched for them, or of which nothing is left. */
const clean = (text: string | undefined) => (text === undefined ? undefined : redactText(text) || undefined)
/** A name must stay, so that people can tell two tests apart. */
const cleanName = (text: string) => redactText(text) || '***'
const cleanOrNull = (text: string | null) => (text === null ? null : cleanName(text))

/** The report as the orchestrator stores it, without secrets. */
export function toStoredTestRun(report: TestReport, { evidenceDays }: EvidenceSettings) {
  const { counts, results, command, ...facts } = report
  return {
    ...facts,
    ...counts,
    keepDays: evidenceDays,
    problem: cleanOrNull(report.problem),
    command: clean(command) ?? null,
    results: results.map(({ error, stack, ...result }) => ({
      ...result,
      name: cleanOrNull(result.name),
      file: cleanOrNull(result.file),
      error: clean(error) ?? null,
      stack: clean(stack) ?? null,
    })),
  }
}

/** Refuses texts when the project did not switch them on. */
export function assertFactsOnly({ evidenceCapture }: EvidenceSettings, { command, results }: TestReport): void {
  const hasText =
    command !== undefined || results.some(({ error, stack }) => error !== undefined || stack !== undefined)
  if (evidenceCapture === 'extended' || !hasText) return
  throw new HttpError(
    409,
    'capture_off',
    'This project does not capture command lines or output. Send the test results without them.',
  )
}

export async function addTestRun(
  deps: RunDeps,
  caller: Caller,
  key: string,
  runId: string,
  report: TestReport,
): Promise<TestReportReceipt> {
  const { access, run } = await ownRun(deps.db, caller.me, key, runId)
  const settings = evidenceSettingsOf(access.project.settings)
  assertFactsOnly(settings, report)
  const sessionId = await required(deps).addTestRun(caller.me.user.id, run.id, toStoredTestRun(report, settings))
  const [stored] = await deps.db
    .select()
    .from(testRuns)
    .where(eq(testRuns.id, TestRunSchema.shape.id.parse(report.id)))
  if (!stored) throw notFound('There is no such test run.')
  return { testRun: toTestRun(stored), sessionId }
}
