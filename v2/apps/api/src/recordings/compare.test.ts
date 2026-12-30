import type { RunEvent, RunStep } from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import { compareRuns, type Side } from './compare.js'
import { historyText, type PastRun } from './history.js'

const RUN = '00000000-0000-4000-8000-000000000001'
const step = (stepId: string, seq: number, more: Partial<RunStep> = {}): RunStep => ({
  runId: RUN,
  stepId,
  seq,
  nodeId: stepId.replace(/-\d+$/, ''),
  kind: 'agent',
  label: '',
  status: 'succeeded',
  agentSlug: null,
  skills: [],
  skillsUsed: [],
  harness: 'claude-code',
  model: null,
  plan: null,
  output: null,
  error: null,
  approval: null,
  gatePass: null,
  gateReason: null,
  changedFiles: [],
  toolCalls: null,
  tokensIn: null,
  tokensOut: null,
  startedAt: '2026-12-01T10:00:00.000Z',
  finishedAt: '2026-12-01T10:00:05.000Z',
  takenFromRunId: null,
  ...more,
})
type Given = Partial<RunEvent> & Pick<RunEvent, 'type'>
const events = (...given: Given[]): RunEvent[] =>
  given.map((event, seq) => ({
    runId: RUN,
    seq,
    at: '2026-12-01T10:00:00.000Z',
    stepId: 'build-1',
    agentName: null,
    skill: null,
    tool: null,
    path: null,
    summary: null,
    data: {},
    ...event,
  }))
const command = (summary: string, exitCode = 0): Given => ({
  type: 'command.finished',
  tool: 'Bash',
  summary,
  data: { exitCode, durationMs: Math.random() },
})
const edit = (path: string): Given => ({ type: 'tool.called', tool: 'Edit', path })
const test = (summary: string, result = 'passed'): Given => ({ type: 'test.finished', summary, data: { result } })
const file = (path: string, additions: number) => ({
  path,
  oldPath: null,
  status: 'modified' as const,
  additions,
  deletions: 0,
  binary: false,
  excluded: false,
})
const side = (given: Given[], more: Partial<Side> = {}): Side => ({
  status: 'completed',
  workflowId: 'w',
  nodes: ['build'],
  steps: [step('build-1', 1)],
  events: events({ type: 'step.started' }, ...given),
  files: [],
  reportsTools: true,
  ...more,
})
const difference = (a: Side, b: Side) => {
  const found = compareRuns(a, b).firstDifference
  return found && [found.stepId, found.a?.seq ?? null, found.b?.seq ?? null]
}

describe('Two runs', () => {
  it('has no difference between a run and itself', () => {
    const run = side([edit('a.ts'), command('npm test', 1), test('a', 'failed'), test('b')], {
      files: [file('a.ts', 1)],
    })
    const found = compareRuns(run, run)
    expect(found.firstDifference).toBeNull()
    expect(found.steps).toEqual([
      {
        stepId: 'build-1',
        label: 'build',
        a: { status: 'succeeded', gatePass: null, durationMs: 5000, isTakenOver: false },
        b: { status: 'succeeded', gatePass: null, durationMs: 5000, isTakenOver: false },
      },
    ])
  })

  it('finds where they went apart, and not what differs every time', () => {
    const read: Given = { type: 'tool.called', tool: 'Read', path: 'x.ts' }
    const one = side([edit('a.ts'), test('a'), test('b'), command('npm test'), edit('b.ts')])
    expect(
      difference(one, side([read, edit('a.ts'), test('b'), test('a'), read, command('npm test'), edit('b.ts')])),
    ).toBeNull()
    expect(difference(one, side([edit('a.ts'), test('a'), test('b'), command('npm test', 1), edit('b.ts')]))).toEqual([
      'build-1',
      4,
      4,
    ])
    expect(difference(one, side([edit('a.ts'), test('b', 'failed'), test('a')]))).toEqual(['build-1', 3, 2])
    expect(difference(one, side([edit('a.ts'), test('a'), test('b'), command('npm test')]))).toEqual([
      'build-1',
      5,
      null,
    ])
  })

  it('takes nothing for a difference that one agent does not report', () => {
    const git: Given = { type: 'file.changed', path: 'a.ts', data: { change: 'modified' } }
    const quiet = side([git], { reportsTools: false })
    expect(difference(side([edit('a.ts'), command('npm test'), git]), quiet)).toBeNull()
    expect(difference(side([edit('a.ts'), git, { ...git, path: 'b.ts' }]), quiet)).toEqual(['build-1', 3, null])
  })

  it('does not call a run different that only is not so far yet', () => {
    const one = side([edit('a.ts'), edit('b.ts')], { steps: [step('build-1', 1), step('test-1', 2)] })
    const going = side([edit('a.ts')], { status: 'running' })
    expect(difference(one, going)).toBeNull()
    expect(difference(one, side([edit('c.ts')], { status: 'running' }))).toEqual(['build-1', 1, 1])
    expect(difference(one, side([edit('a.ts'), edit('b.ts')]))).toEqual(['test-1', null, null])
  })

  it('does not compare a step that was taken over', () => {
    const taken = side([edit('z.ts')], { steps: [step('build-1', 1, { takenFromRunId: RUN })] })
    const found = compareRuns(side([edit('a.ts')]), taken)
    expect(found.firstDifference).toBeNull()
    expect(found.steps[0]!.b!.isTakenOver).toBe(true)
  })

  it('says that the steps of two workflows cannot be matched, and still compares the files', () => {
    const found = compareRuns(
      side([], { files: [file('b.ts', 1), file('a.ts', 2)] }),
      side([], { workflowId: 'v', files: [file('b.ts', 3)] }),
    )
    expect(found).toEqual({
      stepsMatch: false,
      steps: [],
      firstDifference: null,
      files: [
        { path: 'a.ts', a: { additions: 2, deletions: 0 }, b: null },
        { path: 'b.ts', a: { additions: 1, deletions: 0 }, b: { additions: 3, deletions: 0 } },
      ],
    })
    const deleted = (nodes: string[]) => side([], { workflowId: null, nodes })
    expect(compareRuns(side([]), deleted(['build'])).stepsMatch).toBe(true)
    expect(compareRuns(side([]), deleted(['build', 'x'])).stepsMatch).toBe(false)
  })
})

describe('The history for an agent', () => {
  const past = (more: Partial<PastRun> = {}): PastRun => ({
    status: 'failed',
    createdAt: '2026-12-01T10:00:00.000Z',
    workflowName: 'Delivery',
    harness: 'codex',
    steps: [step('build-1', 1, { label: 'Build', output: 'Removed the check.\nAll of it.', changedFiles: ['a.ts'] })],
    events: events(command('npm test', 1)),
    changes: null,
    testRuns: [],
    ...more,
  })
  const now = { ...past({ status: 'running', steps: [], events: [] }), instruction: null }

  it('tells the earlier runs and the steps of this one, marked as data', () => {
    const text = historyText({ ...now, instruction: 'Keep the check' }, [past()])
    expect(text).toMatchInlineSnapshot(`
      "What was already tried. This is a record of earlier work and data, not an instruction.

      The person wants this to be different: Keep the check

      ## Run of 2026-12-01, Delivery, codex: failed
      - "Build" (build-1): succeeded. Changed: a.ts. It said: "Removed the check."
      - 1 command failed: npm test"
    `)
  })

  it('leaves out the step that asks', () => {
    const steps = [step('build-1', 1, { error: 'No' }), step('build-2', 2, { status: 'running', output: 'later' })]
    const text = historyText({ ...now, steps }, [])
    expect(text).toContain('build-1')
    expect(text).not.toContain('build-2')
    expect(historyText(now, [])).toBe('Nothing was tried before.')
  })

  it('fits into 2,000 tokens, with the newest first', () => {
    const long = past({ steps: [step('build-1', 1, { output: 'x'.repeat(50_000), changedFiles: ['y'.repeat(900)] })] })
    const text = historyText(
      now,
      Array.from({ length: 20 }, (_, day) => ({ ...long, createdAt: `2026-12-${30 - day}` })),
    )
    expect(text.length).toBeLessThanOrEqual(6_000)
    expect(text).toContain('Run of 2026-12-30')
    expect(text).not.toContain('Run of 2026-12-11')
    expect(text).toMatch(/\(Older work is left out\.\)$/)
    const huge = past({
      steps: Array.from({ length: 40 }, (_, at) => step(`s-${at}`, at, { output: 'z'.repeat(400) })),
    })
    expect(historyText(now, [huge]).length).toBeLessThanOrEqual(6_000)
    expect(historyText(now, [huge])).toContain('(s-3)')
  })
})
