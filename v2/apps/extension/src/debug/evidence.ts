// A test run as evidence for the platform, and what of it a project records (ADR 0011).
import { randomUUID } from 'node:crypto'
import type { EvidenceCapture, EvidenceItem, EvidenceReceipt } from '@adlc/contracts'
import { PlatformError, type PlatformClient } from '../platform/client.js'
import { readyToSend } from '../runs/evidence.js'
import type { CallPlatform } from '../runs/material.js'
import { allowed, batches, whileAway } from '../runs/sending.js'
import { cut, type ReportedTest } from '@adlc/core/reports'
import type { TestOutcome } from './testRun.js'

/** Of one test run. Each is a line in the history of the run, so a large suite must not bury everything else. */
export const TESTS_SENT_MAX = 500

/** What was left out of a long list, and all that failed is kept first. */
function mostTelling(tests: readonly ReportedTest[]): readonly ReportedTest[] {
  if (tests.length <= TESTS_SENT_MAX) return tests
  const failed = tests.filter(({ status, retries }) => status === 'failed' || retries > 0)
  const others = tests.filter((test) => !failed.includes(test))
  return [...failed, ...others].slice(0, TESTS_SENT_MAX)
}

/** Everything about a test run, in the order of time. */
export function evidenceOf(outcome: TestOutcome, stepId?: string): EvidenceItem[] {
  const { finishedAt, startedAt } = outcome
  const about = (at: Date) => ({ id: randomUUID(), at: at.toISOString(), ...(stepId ? { stepId } : {}) })
  const tests = mostTelling(outcome.tests).map(
    ({ name, file, status, durationMs, error, stack, endedAt }): EvidenceItem => ({
      type: 'test.finished',
      ...about(endedAt ?? finishedAt),
      name: cut(name ?? `${file ?? 'A file'} could not be loaded`, 1_000),
      result: status,
      ...(file ? { path: cut(file, 1_000) } : {}),
      ...(durationMs === null ? {} : { durationMs }),
      ...(error || stack ? { content: [error, stack].filter(Boolean).join('\n\n') } : {}),
    }),
  )
  const browser = outcome.browser.map((event): EvidenceItem =>
    event.type === 'console'
      ? { type: 'browser.console', ...about(event.at), level: 'error', content: event.text }
      : {
          type: 'browser.request',
          ...about(event.at),
          method: event.method,
          url: event.url,
          status: event.status,
          durationMs: event.durationMs,
        },
  )
  const logs = outcome.logs.map(({ path, text }): EvidenceItem => ({
    type: 'log.captured',
    ...about(finishedAt),
    ...(path ? { path } : {}),
    content: text,
  }))
  const items = [...tests, ...browser, ...logs].sort((a, b) => a.at.localeCompare(b.at))
  return [
    ...items,
    {
      type: 'command.finished',
      ...about(finishedAt),
      exitCode: outcome.exitCode,
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      command: outcome.command,
      ...(outcome.output.trim() ? { content: outcome.output } : {}),
    },
  ]
}

export interface SendOptions {
  call: CallPlatform<Pick<PlatformClient, 'sendEvidence'>>
  projectKey: string
  runId: string
  /** The id of this window. */
  clientId: string
  capture: EvidenceCapture
  /** What must not leave this computer: see `secretValuesIn`. */
  secrets: readonly string[]
  signal: AbortSignal
  retryMs?: readonly number[]
}

/** Sends evidence of a run without its secrets. A platform that is away is asked again, and takes nothing twice. */
export async function sendEvidence(items: readonly EvidenceItem[], options: SendOptions): Promise<void> {
  const { call, projectKey, runId, clientId, secrets, signal, retryMs } = options
  let { capture } = options
  const send = (items: EvidenceItem[]): Promise<EvidenceReceipt> =>
    whileAway(() => call((client) => client.sendEvidence(projectKey, runId, { clientId, items })), signal, retryMs)
  for (const batch of batches(readyToSend(items, secrets))) {
    const now = [...allowed(batch, capture)]
    if (now.length === 0) continue
    try {
      await send(now)
    } catch (error) {
      // The owner switched it off meanwhile.
      if (!(error instanceof PlatformError && error.code === 'capture_off') || capture === 'basic') throw error
      capture = 'basic'
      const facts = [...allowed(batch, capture)]
      if (facts.length > 0) await send(facts)
    }
  }
}
