import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { BROKEN_REASONS, NOT_READY, outcomeOf, type EndedRun } from './outcome.js'

const run = (values: Partial<EndedRun> = {}): EndedRun => ({
  status: 'completed',
  error: null,
  isStoppedByRule: false,
  ...values,
})

it('takes the word of the checks for a run that is complete, and of nobody else', () => {
  expect(outcomeOf(run(), { outcome: 'passed', reason: null })).toEqual({ status: 'solved', reason: null })
  expect(outcomeOf(run(), { outcome: 'failed', reason: '2 tests failed' })).toEqual({
    status: 'unsolved',
    reason: '2 tests failed',
  })
  expect(outcomeOf(run(), { outcome: 'broken', reason: 'npm was not found' }).status).toBe('broken')
  expect(() => outcomeOf(run(), undefined)).toThrow(expect.objectContaining({ code: 'checks_missing' }))
})

it('knows why a run did not come to its end, whatever the checks say', () => {
  const passed = { outcome: 'passed', reason: null } as const
  const failed = (error: string, isStoppedByRule = false) =>
    outcomeOf(run({ status: 'failed', error, isStoppedByRule }), passed)
  expect(failed('"Tests" did not pass.')).toEqual({ status: 'unsolved', reason: '"Tests" did not pass.' })
  expect(failed('"Build" was stopped by a rule.', true).status).toBe('stopped_by_rule')
  expect(failed('The VS Code window was offline for 10 minutes.', true).status).toBe('broken')
  expect(outcomeOf(run({ status: 'cancelled' }), passed).status).toBe('broken')
  expect(outcomeOf(run({ status: 'expired' }), passed).status).toBe('broken')
  expect(() => outcomeOf(run({ status: 'running' }), passed)).toThrow(expect.objectContaining({ code: 'run_active' }))
})

it('knows the words of the orchestrator for what broke', () => {
  const source = ['environments/check.py', 'harness/assignments.py', 'runs/runner.py', 'workflows/compiler.py']
    .map((file) => readFileSync(new URL(`../../../../services/orchestrator/app/${file}`, import.meta.url), 'utf8'))
    .join('\n')
  for (const reason of [...BROKEN_REASONS, NOT_READY]) expect(source).toContain(reason)
})

it('skips a try whose environment was not ready, with the reason', () => {
  const error = 'The environment is not ready. Missing or wrong: 1 tool.'
  expect(outcomeOf(run({ status: 'failed', error }), undefined)).toEqual({ status: 'skipped', reason: error })
})
