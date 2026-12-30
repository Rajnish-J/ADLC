import type {
  BenchmarkComparison,
  BenchmarkDetail,
  BenchmarkResults,
  BenchmarkStatus,
  BenchmarkTry,
  BenchmarkTryStatus,
} from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BenchmarkList } from './BenchmarkList.tsx'
import {
  benchmarkRows,
  conclusionOf,
  emptyDraft,
  inputOf,
  pairText,
  runsOf,
  setupLabels,
  stepProblem,
  timeText,
  weakness,
  type BenchmarkDraft,
  workflowsToChoose,
} from './benchmarks.ts'
import { BenchmarkView } from './[id]/BenchmarkView.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }))

const id = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const AT = '2026-01-01T00:00:00.000Z'
const RUN = id(900)
const NAMES = ['Claude Code', 'Copilot', 'Codex']

const cell = { stoppedByRule: 0, broken: 0, skipped: 0, open: 0, medianMs: null, shortestMs: null, longestMs: null }
const pair = (a: number, b: number, values: Partial<BenchmarkComparison>): BenchmarkComparison => ({
  setupIds: [id(a), id(b)],
  kind: 'unclear',
  better: null,
  chance: 0.4,
  ...values,
})
interface Made {
  status?: BenchmarkStatus
  solved?: number[]
  comparisons?: BenchmarkResults['comparisons']
  tries?: BenchmarkTryStatus[]
  changes?: BenchmarkDetail['changes']
}
/** One task, and a setup for each number of solved tries out of three. Setups have the ids 1, 2 and 3. */
function made({ status = 'finished', solved = [3, 1], comparisons = [], tries = ['solved'], changes = [] }: Made = {}) {
  const task = {
    id: id(10),
    version: 1,
    title: 'Retry a payment',
    text: 'Try again.',
    startCommit: 'a'.repeat(40),
    solutionCommit: 'b'.repeat(40),
    testFiles: [],
    prepare: [],
    commands: ['npm test'],
  }
  const results = solved.map((count, at) => ({ setupId: id(at + 1), ...cell, solved: count, counted: 3 }))
  return {
    benchmark: {
      id: id(20),
      name: 'Which one',
      status,
      tries: 3,
      withJudge: false,
      tasks: [task],
      createdAt: AT,
      startedAt: AT,
      finishedAt: null,
    },
    setups: solved.map((_, at) => ({
      id: id(at + 1),
      label: NAMES[at]!,
      harness: 'claude-code',
      workflowId: id(30),
      workflowName: 'Delivery',
      workflowVersion: 2,
      agentsHash: 'x',
      model: null,
    })),
    tries: tries.map((one, at): BenchmarkTry => ({
      id: id(100 + at),
      taskId: task.id,
      setupId: id(1),
      number: at + 1,
      status: one,
      runId: one === 'waiting' ? null : RUN,
      reason: one === 'unsolved' ? '=cmd' : null,
      judge: null,
      workingMs: null,
      startedAt: AT,
      finishedAt: null,
    })),
    results: {
      cells: results.map((one) => ({ taskId: task.id, ...one })),
      setups: results.map((one) => ({ ...one, worstTask: one.solved / 3, bestTask: one.solved / 3 })),
      comparisons,
    },
    changes,
  } satisfies BenchmarkDetail
}

describe('The conclusion', () => {
  it('names the better setup only when the difference is hardly chance', () => {
    const clear = conclusionOf(made({ comparisons: [pair(1, 2, { kind: 'different', better: id(1), chance: 0.02 })] }))
    expect(clear.isClear).toBe(true)
    expect(clear.text).toBe('Claude Code solves these tasks more often than Copilot.')
    expect(clear.limit).toContain('this one task')

    const unclear = conclusionOf(made({ comparisons: [pair(1, 2, {})] }))
    expect(unclear.isClear).toBe(false)
    expect(unclear.text).not.toMatch(/Claude|Copilot/)
    expect(unclear.limit).toContain('does not mean that they are as good as each other')
  })

  it('says nothing while tries are open, whoever leads', () => {
    const comparisons = [pair(1, 2, { kind: 'different', better: id(1), chance: 0.01 })]
    for (const status of ['waiting', 'running', 'stopped'] as const) {
      const { isClear, text } = conclusionOf(made({ status, comparisons, tries: ['solved', 'waiting'] }))
      expect(isClear).toBe(false)
      expect(text).toBe('1 of 2 tries are done, so nothing can be concluded yet.')
    }
  })

  it('needs enough tries that count', () => {
    const { isClear, text, limit } = conclusionOf(
      made({ comparisons: [pair(1, 2, { kind: 'too_few', chance: null })] }),
    )
    expect([isClear, text]).toEqual([false, 'Nothing can be concluded, because too few tries count.'])
    expect(limit).toContain('done again')
  })

  it('compares nothing with one setup', () => {
    expect(conclusionOf(made({ solved: [2] }))).toMatchObject({
      isClear: false,
      text: 'Claude Code solved 2 of 3 tries.',
      limit: expect.stringContaining('Nothing was compared') as string,
    })
  })

  it('has a best of three only when it beats both others', () => {
    const beats = (a: number, b: number) => pair(a, b, { kind: 'different', better: id(a), chance: 0.01 })
    const text = (...comparisons: BenchmarkComparison[]) => conclusionOf(made({ solved: [3, 1, 0], comparisons })).text
    expect(text(beats(1, 2), beats(1, 3), pair(2, 3, {}))).toContain(
      'Claude Code solves these tasks more often than every',
    )
    expect(text(pair(1, 2, {}), beats(1, 3), pair(2, 3, {}))).toContain('No setup is the best of all')
  })

  it('has the numbers of a pair, with the better one first', () => {
    const better = pair(1, 2, { kind: 'different', better: id(2), chance: 0.004 })
    expect(pairText(made({ solved: [0, 3] }), better)).toBe(
      'Copilot solved more than Claude Code: 3 of 3 tries against 0 of 3. Chance alone makes such a difference in ' +
        'fewer than 1 in 100 benchmarks.',
    )
    expect(pairText(made(), pair(1, 2, { kind: 'too_few', chance: null }))).toMatch(/^Nothing can be said/)
  })

  it('says how far the times are apart', () => {
    const one = 60_000
    expect(timeText({ medianMs: null, shortestMs: null, longestMs: null })).toBeNull()
    expect(timeText({ medianMs: one, shortestMs: one, longestMs: one })).not.toContain('(')
    expect(timeText({ medianMs: one, shortestMs: one, longestMs: 2 * one })).toMatch(/\(1 min.* to 2 min/)
  })
})

describe('The page of a benchmark', () => {
  const shown = (values: Made) =>
    renderToStaticMarkup(createElement(BenchmarkView, { projectKey: 'DEMO', detail: made(values) }))

  it('leads with one click from a failed try to its recording', () => {
    const page = shown({ tries: ['unsolved'] })
    const link = /<a[^>]*aria-label="Try 1, not solved[^"]*Open its recording"[^>]*>/.exec(page)
    expect(link?.[0]).toContain(`href="/projects/DEMO/recordings/${RUN}"`)
  })

  it('offers to do only those again that do not count', () => {
    for (const status of ['broken', 'skipped'] as const) expect(shown({ tries: [status] })).toContain('Do it again')
    for (const status of ['solved', 'unsolved', 'stopped_by_rule', 'running'] as const) {
      expect(shown({ tries: [status] })).not.toContain('Do it again')
    }
    const changes = [{ kind: 'workflow_changed' as const, id: id(1), name: 'Claude Code' }]
    expect(shown({ tries: ['broken'], changes })).not.toContain('Do it again')
  })

  it('warns when something changed', () => {
    const page = (kind: 'task_changed' | 'workflow_changed') =>
      shown({ status: 'stopped', changes: [{ kind, id: id(1), name: 'X' }] })
    expect(page('task_changed')).toContain('do not compare the two')
    // The tasks are kept as they were, so it goes on with those.
    expect(page('task_changed')).not.toContain('can only go on')
    expect(page('workflow_changed')).toContain('can only go on')
  })

  it('leads to VS Code until it is over', () => {
    expect(shown({ status: 'waiting', tries: ['waiting'] })).toContain('Run in VS Code')
    expect(shown({ status: 'stopped' })).toContain('Continue in VS Code')
    expect(shown({})).not.toContain('in VS Code<')
  })

  it('exports each try', () => {
    const rows = benchmarkRows(made({ tries: ['solved', 'unsolved'] }))
    expect(rows).toHaveLength(3)
    expect(rows[2]).toEqual(['Retry a payment', 'Claude Code', 2, 'not solved', '=cmd', null, null, null, RUN])
  })
})

it('offers a new benchmark only when there is a task for it', () => {
  const [task] = made().benchmark.tasks
  const list = (archivedAt: string | null) => {
    const tasks = [{ ...task!, checkedAt: AT, createdAt: AT, updatedAt: AT, archivedAt }]
    return renderToStaticMarkup(createElement(BenchmarkList, { projectKey: 'DEMO', benchmarks: [], tasks }))
  }
  expect(list(null)).toContain('href="/projects/DEMO/quality/benchmarks/new"')
  expect(list(AT)).not.toContain('benchmarks/new"')
  expect(list(AT)).toContain('First make a task')
})

describe('A new benchmark', () => {
  it('offers the workflows of the project, and the templates only when it has none', () => {
    const [template, own] = [{ projectId: null }, { projectId: id(1) }]
    expect(workflowsToChoose([template, own])).toEqual([own])
    expect(workflowsToChoose([template])).toEqual([template])
  })

  const names = {
    harness: (one: string) => ({ 'claude-code': 'Claude Code', copilot: 'Copilot' })[one] ?? one,
    workflow: (one: string) => (one === id(30) ? 'Delivery' : 'Quick fix'),
  }
  const draft = (values: Partial<BenchmarkDraft> = {}): BenchmarkDraft => ({
    ...emptyDraft(id(30)),
    name: 'Which one',
    taskIds: [id(1), id(2)],
    ...values,
  })
  const [first] = draft().setups

  it('names a setup after what makes it different', () => {
    expect(setupLabels(draft().setups, names)).toEqual(['Claude Code', 'Copilot'])
    const others = [first!, { ...first!, key: 2, workflowId: id(31) }, { ...first!, key: 3, label: ' Mine ' }]
    expect(setupLabels(others, names)).toEqual(['Claude Code, Delivery', 'Claude Code, Quick fix', 'Mine'])
  })

  it('goes on only when a step is complete', () => {
    expect([0, 1, 2, 3].map((step) => stepProblem(step, draft(), names))).toEqual([null, null, null, null])
    expect(stepProblem(0, draft({ taskIds: [] }), names)).toBe('Choose at least one task.')
    expect(stepProblem(1, draft({ setups: [first!, { ...first!, key: 2 }] }), names)).toContain('are the same')
    expect(stepProblem(1, draft({ setups: [{ ...first!, workflowId: '' }] }), names)).toContain('workflow')
    expect(stepProblem(3, draft({ name: ' ' }), names)).toContain('name')
  })

  it('confirms the number of runs that it sends', () => {
    const wanted = draft({ setups: [{ ...first!, model: ' opus ' }, draft().setups[1]!] })
    const input = inputOf(wanted, names)!
    expect(input).toEqual({
      name: 'Which one',
      taskIds: [id(1), id(2)],
      setups: [
        { label: 'Claude Code, opus', harness: 'claude-code', workflowId: id(30), model: 'opus' },
        { label: 'Copilot', harness: 'copilot', workflowId: id(30) },
      ],
      tries: 3,
      withJudge: false,
    })
    expect(runsOf(wanted)).toBe(input.taskIds.length * input.setups.length * input.tries!)
    expect(inputOf(draft({ taskIds: [] }), names)).toBeNull()
  })

  it('says before it starts when it could not find out anything', () => {
    const tasks = [1, 2, 3, 4, 5].map(id)
    expect(weakness(draft({ taskIds: tasks }))).toBeNull()
    expect(weakness(draft({ taskIds: [id(1)] }))).toContain('too small')
    expect(weakness(draft({ taskIds: tasks, tries: 2 }))).toContain('fewer than 3')
    expect(weakness(draft({ taskIds: tasks, setups: [first!] }))).toContain('nothing is compared')
  })
})
