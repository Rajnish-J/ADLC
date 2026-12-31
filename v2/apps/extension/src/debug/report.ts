// A test run as the platform keeps it, without its secrets, and what of it a project records (ADR 0011).
import {
  TEST_RESULTS_MAX,
  type EvidenceCapture,
  type TestReport,
  type TestReportReceipt,
  type TestRunner,
} from '@adlc/contracts'
import { cleanTests, cleanText, HIDDEN } from '@adlc/core/reports'
import { PlatformError, type PlatformClient } from '../platform/client.js'
import type { CallPlatform } from '../runs/material.js'
import { whileAway } from '../runs/sending.js'
import type { SendOptions } from './evidence.js'
import type { TestOutcome } from './testRun.js'

/** The body of the request without the window. Its texts are there whatever the project records: see `factsOnly`. */
export type CleanReport = Omit<TestReport, 'clientId'>

/**
 * @param secrets See `secretValuesIn`.
 * @param root The folder of the project, which is another one on every computer.
 */
export function reportOf(outcome: TestOutcome, secrets: readonly string[], root: string, stepId?: string): CleanReport {
  const { id, runner, name, commitSha, treeHash, exitCode, counts, isHealthy, isPartial, startedAt, finishedAt } =
    outcome
  const clean = (text: string | null, max: number) => cleanText(text, max, secrets)
  const results = cleanTests(outcome.tests, { secrets, root, max: TEST_RESULTS_MAX })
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
