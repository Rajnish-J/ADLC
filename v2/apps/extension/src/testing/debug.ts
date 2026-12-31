// The debug sessions of a platform. A test run that failed gets one with this diagnosis.
import type { DebugSessionDetail, Diagnosis, EvidenceRef, TestReport, TestReportReceipt } from '@adlc/contracts'
import { testsPassed } from '@adlc/contracts'
import { uuid } from './runs.js'

const TIME = '2026-12-01T08:00:00.000Z'

const ref = (
  number: number,
  source: EvidenceRef['source'],
  text: string,
  seq: number | null = number,
): EvidenceRef => ({
  number,
  source,
  at: TIME,
  text,
  seq,
})

export const diagnosisWith = (more: Partial<Diagnosis> = {}): Diagnosis => ({
  id: uuid(601),
  sessionId: uuid(600),
  version: 1,
  timeline: [
    ref(1, 'request', 'POST /api/orders answered 500'),
    ref(2, 'log', 'The connection pool is empty'),
    ref(3, 'test', 'pays failed'),
  ],
  causes: [
    {
      title: 'The database has no free connection',
      explanation: 'The request got no connection.',
      confidence: 'high',
      evidence: [1, 2],
      nextCheck: 'Look for a client that is not released.',
    },
  ],
  model: null,
  noAiReason: 'not_configured',
  verdict: null,
  rightCause: null,
  ratedBy: null,
  ratedAt: null,
  createdAt: TIME,
  ...more,
})

export function sessionWith(runId: string, more: Partial<DebugSessionDetail> = {}): DebugSessionDetail {
  return {
    session: {
      id: uuid(600),
      runId,
      stepId: 'step-1',
      testRunId: null,
      trigger: 'tests_failed',
      status: 'diagnosed',
      startedBy: null,
      closedBy: null,
      closedAt: null,
      resolution: null,
      createdAt: TIME,
      updatedAt: TIME,
    },
    run: { workflowName: 'Fix', status: 'running', userId: null },
    story: null,
    testRun: null,
    failure: null,
    cause: null,
    failures: [],
    seenBefore: [],
    flaky: [],
    diagnoses: [diagnosisWith()],
    canReadOutput: true,
    canWork: true,
    ...more,
  }
}

/** What the platform answers to a test run. */
export function receiptOf(runId: string, { clientId, counts, results, ...run }: TestReport): TestReportReceipt {
  void [clientId, results]
  const testRun = { ...run, ...counts, runId, stepId: run.stepId ?? null, command: run.command ?? null }
  return { testRun, sessionId: testsPassed(testRun) ? null : uuid(600) }
}
