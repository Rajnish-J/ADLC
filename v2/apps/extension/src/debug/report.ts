// A test run as the platform keeps it, without its secrets, and what of it a project records (ADR 0011).
import {
  TEST_RESULTS_MAX,
  type EvidenceCapture,
  type TestReport,
  type TestReportReceipt,
  type TestRunner,
} from '@adlc/contracts'
import { failureSignature, redactText } from '@adlc/core'
import { PlatformError, type PlatformClient } from '../platform/client.js'
import type { CallPlatform } from '../runs/material.js'
import { whileAway } from '../runs/sending.js'
import type { SendOptions } from './evidence.js'
import { cut, type ReportedTest } from './reports.js'
import type { TestOutcome } from './testRun.js'

/** The body of the request without the window. Its texts are there whatever the project records: see `factsOnly`. */
export type CleanReport = Omit<TestReport, 'clientId'>
type Result = TestReport['results'][number]

/** Together they stay below what the platform takes in one request, also in a script that needs three bytes a sign. */
const FACTS_MAX_CHARS = 250_000
const TEXTS_MAX_CHARS = 250_000
/** A name that has a secret in it, or that is not text. */
const HIDDEN = '***'

const failedFirst = (tests: readonly ReportedTest[]) => {
  const isTelling = ({ status, retries }: ReportedTest) => status === 'failed' || retries > 0
  return [...tests.filter(isTelling), ...tests.filter((test) => !isTelling(test))]
}

/**
 * @param secrets See `secretValuesIn`.
 * @param root The folder of the project, which is another one on every computer.
 */
export function reportOf(outcome: TestOutcome, secrets: readonly string[], root: string, stepId?: string): CleanReport {
  const { id, runner, name, commitSha, treeHash, exitCode, counts, isHealthy, isPartial, startedAt, finishedAt } =
    outcome
  // Cut first and again after it, because what stands for a secret can be longer than the secret.
  const clean = (text: string | null, max: number) => cut(redactText(cut(text ?? '', max), secrets) ?? '', max)
  const cleanName = (text: string | null) => (text === null ? null : clean(text, 1_000) || HIDDEN)
  const results: Result[] = []
  let facts = 0
  let texts = 0
  for (const test of failedFirst(outcome.tests).slice(0, TEST_RESULTS_MAX)) {
    const { line, status, durationMs, retries } = test
    const error = clean(test.error, 10_000)
    const stack = clean(test.stack, 20_000)
    const about = { name: cleanName(test.name), file: cleanName(test.file) }
    const result: Result = {
      ...about,
      line,
      status,
      durationMs: durationMs === null ? null : Math.round(durationMs),
      retries,
      ...(error ? { signature: failureSignature({ ...about, error, ...(stack ? { stack } : {}) }, root) } : {}),
    }
    facts += JSON.stringify(result).length
    if (facts > FACTS_MAX_CHARS) break
    const size = JSON.stringify([error, stack]).length
    if (texts + size <= TEXTS_MAX_CHARS) {
      texts += size
      if (error) result.error = error
      if (stack) result.stack = stack
    }
    results.push(result)
  }
  const command = clean(outcome.command, 10_000)
  return {
    id,
    ...(stepId ? { stepId } : {}),
    runner: runner satisfies TestRunner,
    name: clean(name, 100) || HIDDEN,
    ...(command ? { command } : {}),
    commitSha,
    treeHash,
    counts: { passed: counts.passed, failed: counts.failed, skipped: counts.skipped, broken: counts.broken },
    exitCode,
    problem: clean(outcome.problem, 1_000) || null,
    isHealthy,
    isPartial,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    results,
  }
}

/** Only the facts, for a project that records no more. */
export function factsOnly({ command, results, ...report }: CleanReport): CleanReport {
  void command
  return {
    ...report,
    results: results.map(({ error, stack, ...result }) => {
      void [error, stack]
      return result
    }),
  }
}

/** Sends a test run, after its evidence. The platform then looks for the cause of what failed. */
export async function sendReport(
  report: CleanReport,
  options: Omit<SendOptions, 'call' | 'secrets'> & { call: CallPlatform<Pick<PlatformClient, 'addTestRun'>> },
): Promise<TestReportReceipt> {
  const { call, projectKey, runId, clientId, capture, signal, retryMs } = options
  const send = (now: CleanReport) =>
    whileAway(() => call((client) => client.addTestRun(projectKey, runId, { clientId, ...now })), signal, retryMs)
  if (capture === ('basic' satisfies EvidenceCapture)) return send(factsOnly(report))
  try {
    return await send(report)
  } catch (error) {
    // The owner switched it off meanwhile.
    if (!(error instanceof PlatformError && error.code === 'capture_off')) throw error
    return send(factsOnly(report))
  }
}
