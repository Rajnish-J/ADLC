import { TestReportSchema, type TestReport } from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import list from '../../../../tests/redaction-cases.json' with { type: 'json' }
import { assertFactsOnly, toStoredTestRun } from './testRuns.js'

const SETTINGS = { evidenceCapture: 'extended', evidenceDays: 30 } as Parameters<typeof toStoredTestRun>[1]
const RESULT: TestReport['results'][number] = {
  name: 'pays',
  file: 'a.test.ts',
  line: 3,
  status: 'failed',
  durationMs: 5,
  retries: 0,
}
const REPORT: TestReport = {
  clientId: 'window-1234',
  id: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33',
  runner: 'vitest',
  name: 'Unit tests',
  commitSha: null,
  treeHash: null,
  counts: { passed: 1, failed: 1, skipped: 0, broken: 0 },
  exitCode: 1,
  problem: null,
  isHealthy: null,
  isPartial: false,
  startedAt: '2026-12-22T09:00:00.000Z',
  finishedAt: '2026-12-22T09:00:05.000Z',
  results: [RESULT],
}

it.each(list.cases)('takes $name out before storing, also when the sender did not', ({ text, expected }) => {
  const error = [text].flat().join('')
  const stored = toStoredTestRun({ ...REPORT, command: error, results: [{ ...RESULT, error, stack: error }] }, SETTINGS)
  expect(stored).toMatchObject({ command: expected, results: [{ error: expected, stack: expected }] })
})

it('stores the facts in the shape of the orchestrator', () => {
  const stored = toStoredTestRun(REPORT, SETTINGS)
  expect(stored).not.toHaveProperty('counts')
  expect(stored).toMatchObject({ keepDays: 30, passed: 1, failed: 1, command: null })
  expect(stored.results).toEqual([{ ...RESULT, error: null, stack: null }])
})

describe('a project that does not record output', () => {
  const basic = { ...SETTINGS, evidenceCapture: 'basic' } as typeof SETTINGS
  it('takes the facts and the signature', () => {
    const signed = { ...REPORT, results: [{ ...RESULT, signature: '0123456789abcdef' }] }
    expect(() => assertFactsOnly(basic, signed)).not.toThrow()
  })
  it.each([
    ['a command', { ...REPORT, command: 'npm test' }],
    ['an error', { ...REPORT, results: [RESULT, { ...RESULT, error: 'x' }] }],
    ['a stack', { ...REPORT, results: [{ ...RESULT, stack: 'x' }] }],
  ])('refuses %s', (_what, report) => {
    expect(() => assertFactsOnly(basic, report)).toThrowError(expect.objectContaining({ code: 'capture_off' }))
    expect(() => assertFactsOnly(SETTINGS, report)).not.toThrow()
  })
})

it('does not take a report that makes no sense', () => {
  expect(TestReportSchema.safeParse(REPORT).success).toBe(true)
  for (const wrong of [
    { exitCode: 2 ** 40 },
    { runner: 'mocha' },
    { commitSha: 'main' },
    { output: 'x' },
    { results: [{ ...RESULT, signature: 'x' }] },
    { results: [{ ...RESULT, error: 'a\u0000b' }] },
    { results: Array(2_001).fill(RESULT) },
  ]) {
    expect(TestReportSchema.safeParse({ ...REPORT, ...wrong }).success).toBe(false)
  }
})
