import { QUALITY_MEASURES, type QualityMeasure } from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import {
  lostTests,
  measure,
  namesOf,
  scoreOf,
  selectionOf,
  testsGreenAt,
  valueOf,
  waitedIn,
  type RanTests,
  type RunFacts,
  type Work,
} from './measures.js'

const minutes = (count: number) => count * 60_000
const start = new Date('2026-12-01T10:00:00Z')
const after = (count: number) => new Date(start.getTime() + minutes(count))

const work = (values: Partial<Work> = {}): Work => ({
  agentSlug: 'implementer',
  agentVersion: 'v1',
  harness: 'claude-code',
  model: 'opus',
  toolCalls: 10,
  tokens: 1_000,
  ...values,
})
const run = (values: Partial<RunFacts> = {}): RunFacts => ({
  id: 'r',
  status: 'completed',
  workflowName: 'Delivery',
  harness: 'claude-code',
  model: null,
  startedAt: start,
  finishedAt: after(20),
  waitedMs: 0,
  isRetry: false,
  retries: 0,
  gatesPassed: 0,
  gatesFailed: 0,
  gatesRedone: 0,
  sentBack: 0,
  isRepeated: false,
  testsGreen: null,
  hasLostTests: false,
  work: [work()],
  problems: null,
  ...values,
})
const times = (count: number, values: Partial<RunFacts> = {}) => Array.from({ length: count }, () => run(values))
const valueIn = (runs: RunFacts[], what: QualityMeasure) => {
  const found = measure({ runs }, what)
  return found.kind === 'value' ? found.value : found.kind
}

describe('A share or an average', () => {
  it('has no number below ten runs, and says how many there were', () => {
    expect(measure({ runs: times(9) }, 'finished')).toEqual({ kind: 'too_few', runs: 9 })
    expect(measure({ runs: times(10) }, 'finished')).toEqual({ kind: 'value', value: 1, runs: 10 })
    expect(measure({ runs: [] }, 'finished')).toEqual({ kind: 'too_few', runs: 0 })
    // The runs with data count, not all of them.
    const runs = [...times(9, { testsGreen: true }), ...times(30)]
    expect(measure({ runs }, 'tests_green')).toEqual({ kind: 'too_few', runs: 9 })
  })

  it('leaves out runs without data, and is "not reported" when there is none', () => {
    const silent = { work: [work({ toolCalls: null, tokens: null })] }
    const known = times(10, { work: [work({ toolCalls: 4 })] })
    expect(measure({ runs: [...known, ...times(20, silent)] }, 'tool_calls')).toEqual({
      kind: 'value',
      value: 4,
      runs: 10,
    })
    expect(measure({ runs: times(20, silent) }, 'tool_calls')).toEqual({ kind: 'not_reported' })
    expect(measure({ runs: times(20, silent) }, 'tokens')).toEqual({ kind: 'not_reported' })
    // A real zero is a number.
    expect(valueIn(times(10, { work: [work({ toolCalls: 0 })] }), 'tool_calls')).toBe(0)
  })

  it.each(['cancelled', 'expired', 'running', 'awaiting_approval', 'requested'] as const)(
    'counts no run that is %s',
    (status) => {
      const other = run({ status, testsGreen: true, gatesPassed: 1, problems: { note: 1, approval: 0, block: 0 } })
      for (const what of QUALITY_MEASURES) expect(valueOf(other, what), what).toBeNull()
      expect(valueIn([...times(5), ...times(5, { status: 'failed' }), ...times(50, { status })], 'finished')).toBe(0.5)
    },
  )
})

describe('Each measure', () => {
  it('finished: of the completed and the failed runs, those that completed', () => {
    expect(valueIn([...times(15), ...times(5, { status: 'failed' })], 'finished')).toBe(0.75)
  })

  it('first try: completed, and nothing was sent back or done again', () => {
    expect(valueOf(run({ gatesPassed: 2 }), 'first_try')).toBe(1)
    const others: Partial<RunFacts>[] = [
      { status: 'failed' },
      { isRetry: true },
      { retries: 1 },
      { gatesFailed: 1 },
      { sentBack: 1 },
      { isRepeated: true },
    ]
    for (const values of others) expect(valueOf(run(values), 'first_try'), JSON.stringify(values)).toBe(0)
    // One that repaired itself is finished, only not at the first try.
    expect(valueOf(run({ gatesFailed: 1, gatesRedone: 1, isRepeated: true }), 'finished')).toBe(1)
  })

  it('gates passed: of the gates, and not of the runs', () => {
    const runs = [...times(9, { gatesPassed: 1 }), run({ gatesPassed: 1, gatesFailed: 10 }), ...times(5)]
    expect(measure({ runs }, 'gates_passed')).toEqual({ kind: 'value', value: 0.5, runs: 10 })
    expect(valueOf(run({ gatesPassed: 1, gatesFailed: 3 }), 'gates_passed')).toBe(0.25)
    expect(valueOf(run(), 'gates_passed')).toBeNull()
  })

  it('tests green: of the runs with tests on a known code', () => {
    const runs = [...times(6, { testsGreen: true }), ...times(6, { testsGreen: false }), ...times(3)]
    expect(measure({ runs }, 'tests_green')).toEqual({ kind: 'value', value: 0.5, runs: 12 })
  })

  it('rework: what people sent back, gates that led to more work, and new runs', () => {
    expect(valueOf(run({ sentBack: 1, gatesFailed: 5, gatesRedone: 2, retries: 3 }), 'rework')).toBe(6)
    expect(valueIn([...times(9), run({ retries: 1 })], 'rework')).toBe(0.1)
  })

  it('working time: the median, without waiting for people', () => {
    expect(valueOf(run({ waitedMs: minutes(15) }), 'working_time')).toBe(minutes(5))
    expect(valueOf(run({ startedAt: null }), 'working_time')).toBeNull()
    const long = [...times(9), run({ finishedAt: after(100_000) })]
    expect(valueIn(long, 'working_time')).toBe(minutes(20))
    const even = [...times(5, { finishedAt: after(10) }), ...times(5, { finishedAt: after(20) })]
    expect(valueIn(even, 'working_time')).toBe(minutes(15))
  })

  it('tool calls and tokens: unknown when one step does not tell', () => {
    const two = run({ work: [work({ toolCalls: 3 }), work({ agentSlug: 'reviewer', toolCalls: 4 })] })
    expect(valueOf(two, 'tool_calls')).toBe(7)
    const half = run({ work: [work({ toolCalls: 3 }), work({ agentSlug: 'reviewer', toolCalls: null })] })
    expect(valueOf(half, 'tool_calls')).toBeNull()
    expect(valueOf(run({ work: [] }), 'tokens')).toBeNull()
  })

  it('policy problems: unknown until rules are checked', () => {
    expect(valueOf(run(), 'policy_problems')).toBeNull()
    expect(valueOf(run({ problems: { note: 0, approval: 0, block: 0 } }), 'policy_problems')).toBe(0)
    expect(valueOf(run({ problems: { note: 2, approval: 1, block: 1 } }), 'policy_problems')).toBe(4)
  })
})

it('shows the cancelled and expired runs, the lost tests and the problems next to the measures', () => {
  const problems = { note: 2, approval: 0, block: 1 }
  const runs = [
    ...times(3, { hasLostTests: true, problems }),
    ...times(2, { status: 'failed' }),
    run({ status: 'cancelled', hasLostTests: true, problems }),
    run({ status: 'expired' }),
  ]
  expect(scoreOf({ runs })).toMatchObject({
    ended: { completed: 3, failed: 2, cancelled: 1, expired: 1 },
    runsWithLostTests: 3,
    problems: { note: 6, approval: 0, block: 3 },
    measures: { finished: { kind: 'too_few', runs: 5 }, tests_green: { kind: 'not_reported' } },
  })
})

describe('A row', () => {
  const both = run({
    work: [work({ toolCalls: 3 }), work({ agentSlug: 'reviewer', harness: 'codex', model: null, toolCalls: 4 })],
  })

  it('has a run for each that worked on it', () => {
    expect(namesOf(both, 'harness')).toEqual(['claude-code', 'codex'])
    expect(namesOf(both, 'agent')).toEqual(['implementer', 'reviewer'])
    expect(namesOf(both, 'model')).toEqual(['opus', null])
    expect(namesOf(both, 'workflow')).toEqual(['Delivery'])
    // Before the first step, there is only what it was started for.
    expect(namesOf(run({ work: [] }), 'harness')).toEqual(['claude-code'])
    expect(namesOf(run({ work: [] }), 'agent')).toEqual([null])
    expect(namesOf(run({ work: [work({ model: null })], model: 'asked' }), 'model')).toEqual(['asked'])
  })

  it('counts only the work of its own', () => {
    const { runs, isMeant } = selectionOf([both, run()], 'agent', 'reviewer')
    expect(runs).toEqual([both])
    expect(valueOf(both, 'tool_calls', isMeant)).toBe(4)
    const of = selectionOf([both], 'workflow', 'Delivery')
    expect(valueOf(both, 'tool_calls', of.isMeant)).toBe(7)
  })
})

describe('Waiting for people', () => {
  const asked = (stepId: string, at: number) => ({ type: 'approval.requested', stepId, at: after(at) })
  const decided = (stepId: string, at: number) => ({ type: 'approval.decided', stepId, at: after(at) })

  it('is counted once when two questions are open together', () => {
    const events = [asked('a', 1), asked('b', 2), decided('a', 4), decided('b', 6), asked('c', 10), decided('c', 11)]
    expect(waitedIn(events, after(20))).toBe(minutes(6))
  })

  it('lasts until the end when nobody answers, and needs a question', () => {
    expect(waitedIn([asked('a', 15)], after(20))).toBe(minutes(5))
    expect(waitedIn([decided('a', 3)], after(20))).toBe(0)
    expect(waitedIn([], after(20))).toBe(0)
  })
})

describe('Tests at the end', () => {
  const ran = (values: Partial<RanTests> = {}): RanTests => ({
    name: 'Unit',
    passed: 10,
    failed: 0,
    skipped: 0,
    broken: 0,
    exitCode: 0,
    problem: null,
    isPartial: false,
    treeHash: 'now',
    ...values,
  })

  it('are green when the last ones of each kind passed on the code that was handed in', () => {
    expect(testsGreenAt([ran({ failed: 1, exitCode: 1 }), ran()], 'now')).toBe(true)
    expect(testsGreenAt([ran(), ran({ failed: 1, exitCode: 1 })], 'now')).toBe(false)
    expect(testsGreenAt([ran({ name: 'E2E', failed: 1, exitCode: 1 }), ran()], 'now')).toBe(false)
    expect(testsGreenAt([ran({ passed: 0 })], 'now')).toBe(false)
  })

  it('are not green when the code changed after them, or when only some of them ran', () => {
    expect(testsGreenAt([ran({ treeHash: 'before' })], 'now')).toBe(false)
    expect(testsGreenAt([ran({ isPartial: true })], 'now')).toBe(false)
    expect(testsGreenAt([ran(), ran({ isPartial: true, failed: 1, exitCode: 1 })], 'now')).toBe(false)
  })

  it('are unknown without tests, or when nobody knows the code', () => {
    expect(testsGreenAt([], 'now')).toBeNull()
    expect(testsGreenAt([ran()], null)).toBeNull()
    expect(testsGreenAt([ran({ treeHash: null })], 'now')).toBeNull()
  })

  it('are lost when fewer run, or more are skipped', () => {
    expect(lostTests([ran(), ran({ passed: 9 })])).toBe(true)
    expect(lostTests([ran(), ran({ passed: 9, failed: 1 })])).toBe(false)
    expect(lostTests([ran(), ran({ skipped: 1 })])).toBe(true)
    expect(lostTests([ran(), ran({ passed: 12 })])).toBe(false)
    expect(lostTests([ran(), ran({ passed: 2, isPartial: true })])).toBe(false)
    expect(lostTests([ran(), ran({ passed: 2, broken: 1 })])).toBe(false)
    expect(lostTests([ran(), ran({ name: 'E2E', passed: 2 })])).toBe(false)
  })
})
