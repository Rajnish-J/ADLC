import {
  DebugSessionSchema,
  DiagnosisSchema,
  RunEventSchema,
  RunSchema,
  RunStepSchema,
  TestCaseSchema,
  TestRunSchema,
} from '@adlc/contracts'
import { getTableColumns, type Table } from 'drizzle-orm'
import { expect, it } from 'vitest'
import { debugExample } from './debugExample.js'
import { debugSessions, diagnoses, runEvents, runs, runSteps, testResults, testRuns } from './schema.js'

const ID = '4b0d5c52-6d0e-4c55-9a53-2f5d8f6b1a09'

/** The row as the database gives it back: columns that are left out have their default, or null. */
function stored(table: Table, row: object): unknown {
  const columns = Object.entries(getTableColumns(table)).map(([name, column]) => {
    const now = column.dataType === 'date' && column.hasDefault
    return [name, now ? new Date() : ((column.default as unknown) ?? null)]
  })
  return JSON.parse(JSON.stringify({ ...Object.fromEntries(columns), ...row }))
}

it('is a failed run with a session and a diagnosis that the contracts take', () => {
  const example = debugExample(ID, ID)
  const run = RunSchema.parse(stored(runs, example.run))
  RunStepSchema.parse(stored(runSteps, example.step))
  const events = example.events.map((event) => RunEventSchema.parse(stored(runEvents, event)))
  const testRun = TestRunSchema.parse(stored(testRuns, example.testRun))
  const results = example.results.map((result) => TestCaseSchema.parse(stored(testResults, result)))
  const session = DebugSessionSchema.parse(stored(debugSessions, example.session))
  const diagnosis = DiagnosisSchema.parse(stored(diagnoses, example.diagnosis))

  expect(results.map(({ status }) => status)).toEqual(['passed', 'failed'])
  expect(testRun).toMatchObject({ runId: run.id, passed: 1, failed: 1 })
  expect(session).toMatchObject({ runId: run.id, testRunId: testRun.id, status: 'diagnosed' })
  expect(diagnosis).toMatchObject({ sessionId: session.id, model: null, noAiReason: 'not_configured' })
  // Every event that the timeline names is there.
  expect(events.map(({ seq }) => seq)).toEqual([0, 1, 2, 3, 4])
  for (const { seq } of diagnosis.timeline) expect(seq === null || seq < events.length).toBe(true)
})
