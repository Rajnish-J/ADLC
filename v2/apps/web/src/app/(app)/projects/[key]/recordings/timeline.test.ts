import type { RunEvent, RunEventType, RunStep } from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import {
  clock,
  foldText,
  keyOf,
  nextFailure,
  patchOf,
  reveal,
  rowsOf,
  sectionsOf,
  startOf,
  textOf,
  type Row,
} from './timeline.ts'

const RUN = '4b0d5c52-6d0e-4c55-9a53-2f5d8f6b1a01'
const NOTHING: ReadonlySet<string> = new Set()

let seq = 0
const event = (type: RunEventType, more: Partial<RunEvent> = {}): RunEvent => ({
  runId: RUN,
  seq: seq++,
  at: '2026-12-01T10:00:00.000Z',
  type,
  stepId: 'build',
  agentName: null,
  skill: null,
  tool: null,
  path: null,
  summary: null,
  data: {},
  ...more,
})
const read = (path = 'src/a.ts') => event('tool.called', { tool: 'Read', path })
const edit = (path = 'src/a.ts') => event('tool.called', { tool: 'Edit', path })
const test = (result: string, summary = 'adds') => event('test.finished', { summary, data: { result } })
const command = (exitCode: number | null) => event('command.finished', { summary: 'npm test', data: { exitCode } })
const many = <T>(count: number, make: () => T): T[] => Array.from({ length: count }, make)

const step = (stepId: string, seq: number, more: Partial<RunStep> = {}) =>
  ({ runId: RUN, stepId, seq, nodeId: stepId, label: stepId, status: 'succeeded', ...more }) as RunStep

function told(events: RunEvent[], turned = NOTHING, look?: Parameters<typeof rowsOf>[2]) {
  return rowsOf(sectionsOf(events, [step('build', 0)]), turned, look).map((row) => `${row.level} ${lineOf(row)}`)
}
function lineOf(row: Row): string {
  if (row.kind === 'step') return row.section.title
  if (row.kind === 'round') return `Round ${row.round.number}: ${row.round.text}`
  return row.kind === 'fold' ? foldText(row.fold) : textOf(row.event)
}

describe('what a recording shows at first', () => {
  it('counts reads, searches and passed tests, and shows everything else', () => {
    const search = event('tool.called', { tool: 'Grep' })
    const events = [read(), read(), search, edit(), test('passed'), test('skipped'), test('passed'), command(0)]
    expect(told(events)).toEqual([
      '1 build',
      '2 3 reads and searches',
      '2 Changed src/a.ts',
      '2 2 tests passed, 1 test skipped',
      '2 npm test: exit code 0',
    ])
  })

  it('never folds a failure away', () => {
    const failures = [
      event('tool.failed', { tool: 'Read', path: 'gone.ts' }),
      test('failed'),
      command(1),
      command(null),
      event('gate.evaluated', { data: { pass: false } }),
      event('browser.request', { summary: 'GET /api', data: { status: 500 } }),
    ]
    const events = failures.flatMap((failure) => [read(), read(), failure, read(), read()])
    expect(told(events)).toEqual(
      expect.arrayContaining([
        '2 Used Read for gone.ts, and it failed',
        '2 adds: failed',
        '2 npm test: exit code 1',
        '2 npm test: stopped before it ended',
        '2 Gate not passed',
        '2 Browser request failed, GET /api, status 500',
      ]),
    )
  })

  it('shows one read as it is, not as a line that has to be opened', () => {
    expect(told([edit(), read('src/b.ts'), command(0)])).toContain('2 Read src/b.ts')
  })

  it('opens and closes steps and folds', () => {
    const events = [read(), read(), edit()]
    const fold = `fold ${events[0]!.seq}`
    expect(told(events, new Set([fold]))).toEqual([
      '1 build',
      '2 2 reads and searches',
      '3 Read src/a.ts',
      '3 Read src/a.ts',
      '2 Changed src/a.ts',
    ])
    expect(told(events, new Set(['step build']))).toEqual(['1 build'])
  })
})

describe('steps', () => {
  it('come in the order in which they began, and say when it is another try', () => {
    const steps = [step('plan', 0), step('build', 1), step('build~2', 2, { nodeId: 'build', label: 'build' })]
    const events = [
      event('session.started', { stepId: null }),
      event('step.started', { stepId: 'plan' }),
      event('capture.paused', { stepId: null }),
      event('step.started'),
      event('step.started', { stepId: 'build~2' }),
    ]
    const found = sectionsOf(events, steps)
    expect(found.map(({ title }) => title)).toEqual(['Before the first step', 'plan', 'build', 'build, second time'])
    // What has no step stays where it happened.
    expect(found[1]!.events.map(({ type }) => type)).toEqual(['step.started', 'capture.paused'])
  })

  it('end with their end, also when the agent told something later', () => {
    const [end, late] = [event('step.completed', { data: { status: 'failed' } }), edit()]
    expect(sectionsOf([end, late], [])[0]!.events).toEqual([late, end])
  })
})

describe('rounds of editing and testing', () => {
  const long = () => [
    ...many(20, read),
    edit(),
    edit(),
    test('failed'),
    ...many(5, read),
    edit(),
    command(1),
    ...many(3, read),
    edit(),
    test('passed'),
    event('step.completed', { data: { status: 'succeeded' } }),
  ]

  it('divide a long step, and what led to a change is with the change', () => {
    expect(told(long())).toEqual([
      '1 build',
      '2 20 reads and searches',
      '2 Round 1: 2 changes, 1 test failed',
      '3 Changed src/a.ts',
      '3 Changed src/a.ts',
      '3 adds: failed',
      '2 Round 2: 1 change, 1 command failed',
      '3 5 reads and searches',
      '3 Changed src/a.ts',
      '3 npm test: exit code 1',
      '2 Round 3: 1 change, tests passed',
      '3 3 reads and searches',
      '3 Changed src/a.ts',
      '3 adds: passed',
      '3 Step ended: succeeded',
    ])
  })

  it('are left out of a short step, and of one that was tried once', () => {
    expect(told([edit(), test('failed'), edit(), test('passed')]).join()).not.toContain('Round')
    expect(told([...many(40, read), edit(), test('passed')]).join()).not.toContain('Round')
  })
})

describe('looking for something', () => {
  const events = () => [read('src/auth.ts'), read('src/pay.ts'), edit('src/pay.ts'), command(1), test('passed', 'pays')]

  it('finds what is folded too, and leaves the rest out', () => {
    expect(told(events(), NOTHING, { text: 'PAY read', kind: null })).toEqual(['1 build', '2 Read src/pay.ts'])
    expect(told(events(), NOTHING, { text: 'nowhere', kind: null })).toEqual([])
  })

  it('shows one kind of event', () => {
    const look = (kind: 'changes' | 'commands' | 'failures') => told(events(), NOTHING, { text: '', kind }).slice(1)
    expect(look('changes')).toEqual(['2 Changed src/pay.ts'])
    expect(look('commands')).toEqual(['2 npm test: exit code 1', '2 pays: passed'])
    expect(look('failures')).toEqual(['2 npm test: exit code 1'])
  })
})

describe('moving', () => {
  const events = [read(), read(), command(1), read(), read(), test('failed')]
  const sections = sectionsOf(events, [])
  const rows = rowsOf(sections, NOTHING)

  it('goes to the next failure, and from the last one to the first', () => {
    const [step, fold, first] = [rows[0]!, rows[1]!, rows[2]!]
    expect(nextFailure(sections, null)).toBe(events[2])
    expect(nextFailure(sections, step)).toBe(events[2])
    expect(nextFailure(sections, fold)).toBe(events[2])
    expect(nextFailure(sections, first)).toBe(events[5])
    expect(nextFailure(sections, rows.at(-1)!)).toBe(events[2])
    expect(nextFailure(sectionsOf([read()], []), null)).toBeNull()
  })

  it('opens what hides an event that a link leads to', () => {
    const hidden = events[1]!.seq
    const turned = reveal(sections, new Set(['step build']), hidden)!
    expect(rowsOf(sections, turned).map(({ key }) => key)).toContain(keyOf({ seq: hidden }))
    expect(reveal(sections, NOTHING, 99_999)).toBeNull()
  })

  it('opens a failed run at the last failure, and any other at its beginning', () => {
    expect(startOf(sections, true)).toBe(events[5]!.seq)
    expect(startOf(sections, false)).toBeNull()
  })
})

it('groups 10,000 events quickly', () => {
  const events = many(2_500, () => [read(), read(), edit(), test('failed')]).flat()
  const start = performance.now()
  expect(rowsOf(sectionsOf(events, []), NOTHING).length).toBeGreaterThan(5_000)
  expect(performance.now() - start).toBeLessThan(500)
})

it('counts the time from the start of the run', () => {
  const start = '2026-12-01T10:00:00.000Z'
  expect(clock(start, '2026-12-01T10:04:12.900Z')).toBe('04:12')
  expect(clock(start, '2026-12-01T11:04:12.000Z')).toBe('1:04:12')
  // The clocks of two computers are not the same.
  expect(clock(start, '2026-12-01T09:59:58.000Z')).toBe('00:00')
})

it('tells what the agent of ADLC did in the same words', () => {
  const call = (tool: string) => textOf(event('tool.called', { tool, path: 'src/a.ts' }))
  for (const [tool, text] of [
    ['read_file', 'Read'],
    ['search_files', 'Searched'],
    ['write_file', 'Wrote'],
    ['multi_edit', 'Changed'],
  ]) {
    expect(call(tool!), tool).toContain(text)
  }
  const asked = event('usage', { summary: 'big', data: { tokensIn: 9, tokensOut: 2 } })
  expect(textOf(asked)).toBe('Asked big, 9 tokens in, 2 tokens out')
})

describe('the part of a patch about one file', () => {
  const patch = [
    'diff --git a/web/src/a.ts b/web/src/a.ts',
    '--- a/web/src/a.ts',
    '+++ b/web/src/a.ts',
    '@@ -1 +1 @@',
    '-old',
    '+new',
    'diff --git a/b.ts b/b.ts',
    '--- /dev/null',
    '+++ b/b.ts',
    '@@ -0,0 +1 @@',
    '+b',
    '',
  ].join('\n')

  it('is found by the path in the repository or in the open folder', () => {
    expect(patchOf(patch, 'src/a.ts')).toBe('@@ -1 +1 @@\n-old\n+new\n')
    expect(patchOf(patch, 'b.ts')).toBe('@@ -0,0 +1 @@\n+b\n')
  })
  it('is null for another file', () => {
    expect(patchOf(patch, 'a.ts/x')).toBeNull()
    expect(patchOf(patch, 'rc/a.ts')).toBeNull()
  })
})
