// The failed run of the demo project, so that the Debug page has something to show. Everything in it is made up.
import { failureSignature } from '@adlc/core'
import { QUICK_FIX } from './catalog.js'
import type { debugSessions, diagnoses, runEvents, runs, runSteps, testResults, testRuns } from './schema.js'

const RUN = '4b0d5c52-6d0e-4c55-9a53-2f5d8f6b1a01'
const TEST_RUN = '4b0d5c52-6d0e-4c55-9a53-2f5d8f6b1a02'
const SESSION = '4b0d5c52-6d0e-4c55-9a53-2f5d8f6b1a03'
const DIAGNOSIS = '4b0d5c52-6d0e-4c55-9a53-2f5d8f6b1a04'

const time = (clock: string) => new Date(`2026-12-01T${clock}Z`)
const STEP = 'implement'

const FAILURE = {
  file: 'src/payments/retry.test.ts',
  name: 'Checkout > retries a failed payment',
  error: 'AssertionError: expected status 200, got 500',
  stack: '    at src/payments/retry.test.ts:27:31',
}

/** The rows of the example. seed.ts adds them once. */
export function debugExample(projectId: string, userId: string) {
  const run: typeof runs.$inferInsert = {
    id: RUN,
    projectId,
    workflowVersion: 1,
    workflowName: QUICK_FIX.name,
    specSnapshot: QUICK_FIX,
    driver: 'orchestrator',
    origin: 'web',
    status: 'failed',
    userId,
    prompt: 'Example: retry a payment that failed.',
    error: 'The tests failed.',
    createdAt: time('10:00:00'),
    startedAt: time('10:00:00'),
    finishedAt: time('10:02:00'),
    updatedAt: time('10:02:00'),
  }
  const step: typeof runSteps.$inferInsert = {
    runId: RUN,
    stepId: STEP,
    seq: 0,
    nodeId: STEP,
    kind: 'agent',
    label: 'Implement',
    status: 'failed',
    agentSlug: 'implementer',
    error: 'The tests failed.',
    changedFiles: ['src/payments/retry.ts'],
    startedAt: time('10:00:00'),
    finishedAt: time('10:02:00'),
  }
  const event = { runId: RUN, stepId: STEP }
  const events: (typeof runEvents.$inferInsert)[] = [
    { ...event, seq: 0, at: time('10:00:00'), type: 'step.started' },
    { ...event, seq: 1, at: time('10:00:40'), type: 'file.changed', path: 'src/payments/retry.ts' },
    {
      ...event,
      seq: 2,
      at: time('10:01:16.120'),
      type: 'browser.request',
      summary: 'POST /api/payments/retry',
      data: { status: 500 },
    },
    {
      ...event,
      seq: 3,
      at: time('10:01:46.310'),
      type: 'test.finished',
      path: FAILURE.file,
      summary: FAILURE.name,
      data: { result: 'failed', durationMs: 30_190 },
    },
    { ...event, seq: 4, at: time('10:02:00'), type: 'step.completed', data: { status: 'failed' } },
  ]

  const testRun: typeof testRuns.$inferInsert = {
    id: TEST_RUN,
    runId: RUN,
    stepId: STEP,
    runner: 'vitest',
    name: 'Unit tests',
    command: 'npm test',
    passed: 1,
    failed: 1,
    exitCode: 1,
    startedAt: time('10:01:10'),
    finishedAt: time('10:01:47'),
    createdAt: time('10:01:47'),
  }
  const results: (typeof testResults.$inferInsert)[] = [
    {
      testRunId: TEST_RUN,
      seq: 0,
      name: 'Checkout > pays for the cart',
      file: FAILURE.file,
      line: 12,
      status: 'passed',
      durationMs: 41,
    },
    {
      ...FAILURE,
      testRunId: TEST_RUN,
      seq: 1,
      line: 24,
      status: 'failed',
      durationMs: 30_190,
      signature: failureSignature(FAILURE),
    },
  ]
  const session: typeof debugSessions.$inferInsert = {
    id: SESSION,
    runId: RUN,
    stepId: STEP,
    testRunId: TEST_RUN,
    trigger: 'tests_failed',
    status: 'diagnosed',
    startedBy: userId,
    createdAt: time('10:01:47'),
    updatedAt: time('10:01:50'),
  }
  const diagnosis: typeof diagnoses.$inferInsert = {
    id: DIAGNOSIS,
    sessionId: SESSION,
    version: 1,
    timeline: [
      {
        number: 1,
        source: 'request',
        at: time('10:01:16.120').toISOString(),
        text: 'POST /api/payments/retry was sent and answered 500 after 30 seconds',
        seq: 2,
      },
      {
        number: 2,
        source: 'log',
        at: time('10:01:46.131').toISOString(),
        text: 'timeout exceeded when trying to connect',
        seq: null,
      },
      {
        number: 3,
        source: 'test',
        at: time('10:01:46.310').toISOString(),
        text: `${FAILURE.name} failed: expected status 200, got 500`,
        seq: 3,
      },
      { number: 4, source: 'change', at: null, text: 'The run changed src/payments/retry.ts', seq: 1 },
    ],
    causes: [
      {
        title: 'The database pool has no free connection',
        explanation: 'The request waited 30 seconds for a connection. The run changed the code that opens one.',
        confidence: 'medium',
        evidence: [1, 2, 4],
        nextCheck: 'Does retryPayment() give its connection back when it throws?',
      },
      {
        title: 'The test database is not running',
        explanation: 'A server that cannot reach its database fails in the same way.',
        confidence: 'low',
        evidence: [2],
        nextCheck: 'Does the health address of the project answer?',
      },
    ],
    noAiReason: 'not_configured',
    createdAt: time('10:01:50'),
  }
  return { run, step, events, testRun, results, session, diagnosis }
}
