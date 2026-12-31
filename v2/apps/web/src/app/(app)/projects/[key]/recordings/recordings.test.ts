import {
  RecordingAboutSchema,
  RUN_PATTERNS,
  RunComparisonSchema,
  type Actor,
  type RecordingAbout,
  type RecordingInsights,
  type RecordingSummary,
  type RecurringPattern,
  type RunComparison,
  type RunPattern,
  type RunStep,
} from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { toCreateInput, valuesOf } from '../memory/memory.ts'
import { Insights } from './[runId]/Insights.tsx'
import { RecordingView } from './[runId]/RecordingView.tsx'
import { TryAgain } from './[runId]/TryAgain.tsx'
import { isOtherStep, namesOf, stepText, testsText } from './compare/compare.ts'
import { CompareView } from './compare/CompareView.tsx'
import { besidePatterns, draftOf } from './patterns.ts'
import { RecordingRows } from './RecordingRows.tsx'
import {
  agentChoices,
  compareHref,
  factsOf,
  filterOf,
  gapsOf,
  isFiltered,
  listPath,
  NO_FILTER,
  placeOf,
  recordingHref,
  retryChance,
} from './recordings.ts'
import { RecurringPatterns } from './RecurringPatterns.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }))

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [RUN, OTHER] = [uuid(1), uuid(2)]
const TIME = '2026-12-01T10:00:00.000Z'
const project = { key: 'DEMO', settings: {} }
const HELP = {
  actor: { userId: uuid(6), orgRole: 'member', projectRole: 'owner' } as Actor,
  stories: [],
  agents: { implementer: uuid(50) },
}

const step = (more: Partial<RunStep> = {}): RunStep => ({
  runId: RUN,
  stepId: 'build',
  seq: 0,
  nodeId: 'build',
  kind: 'agent',
  label: 'Build',
  status: 'failed',
  agentSlug: 'implementer',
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
  startedAt: TIME,
  finishedAt: TIME,
  takenFromRunId: null,
  ...more,
})

const COMPLETE: RecordingSummary['completeness'] = {
  agents: [{ harness: 'claude-code', reportsTools: true }],
  capture: 'extended',
  pauses: 0,
  isDeleted: false,
  expired: 0,
}

function aboutWith(more: Partial<RecordingAbout> = {}, run: object = {}): RecordingAbout {
  return RecordingAboutSchema.parse({
    run: {
      id: RUN,
      projectId: uuid(9),
      storyId: uuid(8),
      taskId: null,
      workflowId: uuid(7),
      workflowVersion: 1,
      workflowName: 'Delivery',
      driver: 'orchestrator',
      origin: 'web',
      status: 'failed',
      userId: uuid(6),
      harness: 'claude-code',
      model: null,
      prompt: null,
      error: null,
      tokensIn: 0,
      tokensOut: 0,
      createdAt: TIME,
      claimedAt: TIME,
      startedAt: TIME,
      finishedAt: '2026-12-01T10:14:00.000Z',
      updatedAt: TIME,
      ...run,
    },
    story: { key: 'DEMO-7', number: 7, title: 'Pay <b>again</b>' },
    attempts: 1,
    events: 400,
    completeness: COMPLETE,
    steps: [step()],
    changes: null,
    saved: [{ stepId: 'build', until: '2999-01-01T00:00:00.000Z' }],
    retries: [],
    canReadOutput: true,
    canRetry: true,
    canSeeScores: true,
    ...more,
  })
}

describe('addresses', () => {
  it('keep the filter, and ignore what the API would refuse', () => {
    const search = { story: '7', result: 'failed', file: 'src/pay.ts', failedCommand: 'true', agent: 'No Agent!' }
    const filter = filterOf(search)
    expect(filter).toEqual({ ...NO_FILTER, story: 7, result: 'failed', file: 'src/pay.ts', failedCommand: true })
    expect(listPath('DEMO', filter, RUN)).toBe(
      `/projects/DEMO/recordings?story=7&result=failed&file=src%2Fpay.ts&failedCommand=true&before=${RUN}`,
    )
    expect(isFiltered(filterOf({ result: 'great', story: '-1', failedCommand: 'false' }))).toBe(false)
  })

  it('lead to a moment or a step, and back', () => {
    expect(recordingHref('DEMO', RUN)).toBe(`/projects/DEMO/recordings/${RUN}`)
    expect(recordingHref('DEMO', RUN, { seq: 0 })).toBe(`/projects/DEMO/recordings/${RUN}?at=0`)
    expect(recordingHref('DEMO', RUN, { step: 'build~2' })).toBe(`/projects/DEMO/recordings/${RUN}?step=build%7E2`)
    expect(placeOf({ at: '12' })).toEqual({ seq: 12 })
    expect(placeOf({ step: 'build~2' })).toEqual({ step: 'build~2' })
    for (const none of [{}, { at: '-1' }, { at: '1e3' }, { at: ['1', '2'] }, { step: '' }]) {
      expect(placeOf(none)).toBeNull()
    }
  })

  it('offer an agent that is not known by name while it is picked', () => {
    expect(agentChoices('my-agent').at(-1)).toEqual({ value: 'my-agent', label: 'my-agent' })
    expect(agentChoices(null).map(({ label }) => label)).toContain('GitHub Copilot')
  })
})

describe('what is missing in a recording', () => {
  it('is told in a text of its own for each reason', () => {
    expect(gapsOf(COMPLETE)).toEqual([])
    const texts = [
      { agents: [{ harness: 'copilot', reportsTools: false }] },
      { pauses: 2 },
      { isDeleted: true },
      { expired: 1 },
      { capture: 'basic' as const },
    ].map((gap) => gapsOf({ ...COMPLETE, ...gap }))
    expect(texts.map(({ length }) => length)).toEqual([1, 1, 1, 1, 1])
    expect(texts[0]![0]).toContain('GitHub Copilot does not report tools and commands.')
    expect(texts[1]![0]).toContain('was paused 2 times')
    expect(texts[2]![0]).toContain('was deleted')
    expect(texts[3]![0]).toContain('1 output was deleted at the end date')
    expect(new Set(texts.flat()).size).toBe(5)
  })
})

describe('trying again', () => {
  const now = new Date(TIME)

  it('is possible from a step whose files are saved', () => {
    expect(retryChance(step(), aboutWith(), now)).toEqual({ until: '2999-01-01T00:00:00.000Z' })
    expect(retryChance(step({ kind: 'gate' }), aboutWith(), now)).toBeNull()
  })

  it.each([
    ['may not start a run', aboutWith({ canRetry: false }), step(), false],
    ['still going on', aboutWith({}, { status: 'running' }), step(), false],
    ['did not do the step itself', aboutWith(), step({ takenFromRunId: OTHER }), false],
    ['were not saved', aboutWith({ saved: [] }), step(), true],
    [
      'kept until 2026-11-30',
      aboutWith({ saved: [{ stepId: 'build', until: '2026-11-30T00:00:00.000Z' }] }),
      step(),
      true,
    ],
  ])('says why not: %s', (why, about, of, fromStart) => {
    const chance = retryChance(of, about, now)!
    expect(chance.why).toContain(why)
    expect(chance).toMatchObject({ fromStart })
  })

  const html = (about: RecordingAbout) =>
    renderToStaticMarkup(createElement(TryAgain, { project, about, step: about.steps[0]!, title: 'Build' }))

  it('offers both ways back, and says where the files are', () => {
    const shown = html(aboutWith())
    expect(shown).toContain('Try again from here')
    expect(shown).toContain(`href="vscode://adlc.adlc-extension/restore?project=DEMO&amp;run=${RUN}&amp;step=build"`)
    expect(shown).toContain('only on the computer where the run worked')
    // The product never promises the same result.
    expect(shown.toLowerCase()).not.toContain('reproduce')
  })

  it('offers a new run from the beginning when the files are gone', () => {
    expect(html(aboutWith({ saved: [] }))).toContain('Start a new run from the beginning')
    expect(html(aboutWith({ saved: [] }, { workflowId: null }))).not.toContain('Start a new run')
    expect(html(aboutWith({ saved: [], story: null }))).not.toContain('Start a new run')
  })
})

describe('the pages', () => {
  const rows = (more: Partial<Parameters<typeof RecordingRows>[0]> = {}) =>
    renderToStaticMarkup(
      createElement(RecordingRows, {
        projectKey: 'DEMO',
        recordings: [aboutWith()],
        nextCursor: null,
        filter: NO_FILTER,
        filtered: false,
        isOlder: false,
        ...more,
      }),
    )

  it('list runs with their result, length, agent and what is missing', () => {
    const completeness = { ...COMPLETE, pauses: 1, agents: [{ harness: 'codex', reportsTools: false }] }
    const html = rows({ recordings: [aboutWith({ completeness, attempts: 2 })] })
    for (const text of ['failed', 'took 14 min 0 s', 'Codex', '400 events', 'work was sent back once', 'paused']) {
      expect(html).toContain(text)
    }
    expect(html).toContain('tools not reported')
    expect(html).toContain(`href="${compareHref('DEMO', RUN)}"`)
    // What people and agents wrote is text.
    expect(html).toContain('Pay &lt;b&gt;again&lt;/b&gt;')
  })

  it('lead to older recordings with the same filter, and say why the list is empty', () => {
    const filter = { ...NO_FILTER, story: 7 }
    expect(rows({ nextCursor: OTHER, filter })).toContain(
      `href="/projects/DEMO/recordings?story=7&amp;before=${OTHER}"`,
    )
    expect(rows({ recordings: [] })).toContain('Nothing is recorded yet')
    expect(rows({ recordings: [], filtered: true })).toContain('No recording matches')
  })

  it('link a run with the one it tried again from, and with those that tried again from it', () => {
    const about = aboutWith(
      { retries: [{ id: uuid(3), fromStepId: 'build', status: 'completed' }] },
      { parentRunId: OTHER, fromStepId: 'build', retryInstruction: 'Keep the check.' },
    )
    const html = renderToStaticMarkup(
      createElement(RecordingView, { project, about, place: null, insights: null, help: HELP }),
    )
    expect(html).toContain('Tried again from Build')
    expect(html).toContain('Keep the check.')
    for (const [a, b] of [
      [OTHER, RUN],
      [RUN, uuid(3)],
    ]) {
      expect(html).toContain(`href="/projects/DEMO/recordings/compare?a=${a}&amp;b=${b}"`)
    }
    expect(html).toContain(`href="/api/v1/projects/DEMO/runs/${RUN}/recording/export"`)
  })

  it('count a run that was sent back', () => {
    expect(factsOf(aboutWith({ attempts: 4 }))).toContain('work was sent back 3 times')
  })
})

describe('the comparison', () => {
  const done = { status: 'succeeded' as const, gatePass: null, durationMs: 65_000, isTakenOver: false }
  function comparisonWith(more: Partial<RunComparison> = {}): RunComparison {
    const { steps, changes, saved, retries, canReadOutput, canRetry, canSeeScores, ...summary } = aboutWith()
    void [steps, changes, saved, retries, canReadOutput, canRetry, canSeeScores]
    const later = { ...summary.run, id: OTHER, parentRunId: RUN, fromStepId: 'build', status: 'completed' }
    const event = {
      runId: RUN,
      seq: 127,
      at: TIME,
      type: 'command.finished',
      stepId: 'build',
      agentName: null,
      skill: null,
      tool: 'Bash',
      path: null,
      summary: 'rm -rf <dist>',
      data: { exitCode: 1 },
    }
    return RunComparisonSchema.parse({
      a: { ...summary, durationMs: 840_000, tests: { runs: 3, passed: 46, failed: 2, skipped: 0 } },
      b: { ...summary, run: later, durationMs: null, tests: null },
      isSameStory: true,
      stepsMatch: true,
      steps: [{ stepId: 'build', label: 'Build', a: { ...done, status: 'failed' }, b: done }],
      firstDifference: { stepId: 'build', a: event, b: null },
      files: [{ path: 'src/pay.ts', a: { additions: 4, deletions: 1 }, b: null }],
      ...more,
    })
  }
  const page = (more?: Partial<RunComparison>) =>
    renderToStaticMarkup(createElement(CompareView, { projectKey: 'DEMO', comparison: comparisonWith(more) }))

  it('shows first where the two went apart, and links to that moment', () => {
    const html = page()
    expect(html).toContain('They went apart in Build')
    expect(html).toContain('rm -rf &lt;dist&gt;: exit code 1')
    expect(html).toContain(`href="/projects/DEMO/recordings/${RUN}?at=127"`)
    expect(html).toContain('Did nothing more in this step')
    expect(html.indexOf('They went apart')).toBeLessThan(
      html.indexOf('46 passed, 2 failed, in the last of 3 test runs'),
    )
    for (const text of ['First run', 'Tried again', 'No tests were run', 'Not over yet', '+4 −1', 'Not changed']) {
      expect(html).toContain(text)
    }
  })

  it('says when there is no difference, and when the runs cannot be compared', () => {
    expect(page({ firstDifference: null })).toContain('They did not.')
    expect(page({ firstDifference: null, stepsMatch: false, steps: [] })).toContain('different workflows')
    expect(page({ isSameStory: false })).toContain('did not work on the same story')
  })

  it('names the two by their time when neither tried again from the other', () => {
    const { a, b } = comparisonWith()
    const other = { ...b, run: { ...b.run, parentRunId: null, createdAt: '2026-11-01T10:00:00.000Z' } }
    expect(namesOf({ a, b: other })).toEqual(['Later run', 'Earlier run'])
    expect(namesOf({ a: b, b: a })).toEqual(['Tried again', 'First run'])
  })

  it('does not count time or work that was taken over as a difference', () => {
    expect(isOtherStep({ a: done, b: { ...done, durationMs: 1 } })).toBe(false)
    expect(isOtherStep({ a: done, b: { ...done, status: 'skipped', isTakenOver: true } })).toBe(false)
    expect(isOtherStep({ a: done, b: null })).toBe(true)
    expect(stepText({ ...done, gatePass: false })).toBe('succeeded, gate not passed, 1 min 5 s')
    expect(stepText(null)).toBe('Not reached')
    expect(testsText({ runs: 1, passed: 3, failed: 0, skipped: 1 })).toBe('3 passed, 0 failed, 1 skipped')
  })
})

describe('mistakes', () => {
  const removed: RunPattern = {
    kind: 'tests_removed',
    subject: 'src/pay.test.ts',
    text: 'The file with tests src/pay.test.ts was deleted.',
    agentSlug: 'implementer',
    seqs: [],
  }
  const again: RunPattern = {
    kind: 'command_failed_again',
    subject: 'npm test',
    text: 'The same command failed 3 times: npm test',
    agentSlug: 'deleted-agent',
    seqs: [4, 9, 12],
  }
  const INSIGHTS: RecordingInsights = {
    summary: [
      { part: 'done', text: '2 files changed: a.ts, b.ts.', seqs: [3] },
      { part: 'wrong', text: again.text, seqs: again.seqs },
    ],
    patterns: [removed, again],
  }
  const view = (more: Partial<Parameters<typeof Insights>[0]> = {}) =>
    renderToStaticMarkup(
      createElement(Insights, {
        project,
        about: aboutWith({}, { status: 'completed' }),
        insights: INSIGHTS,
        help: HELP,
        onPick: () => {},
        ...more,
      }),
    )
  const viewer = { ...HELP, actor: { ...HELP.actor, projectRole: 'viewer' } as Actor }

  it('shows removed tests also when the run succeeded and no event names them', () => {
    const html = view()
    expect(html).toContain('tests removed or skipped')
    // Before what can be folded.
    expect(html.indexOf(removed.text)).toBeLessThan(html.indexOf('<details'))
    expect(html).toContain('nothing went wrong, 1 mistake to learn from')
  })

  it('says each thing once, and leads to its events', () => {
    expect(besidePatterns(INSIGHTS).map(({ part }) => part)).toEqual(['done'])
    const html = view()
    expect(html.split(again.text)).toHaveLength(2)
    expect(html).toContain('Show it')
    expect(html).toContain('Show 1 of 3')
  })

  it('offers the memory and the instructions to those who can use them', () => {
    const html = view()
    expect(html).toContain('Add to memory')
    expect(html).toContain(`href="/projects/DEMO/agents/${uuid(50)}"`)
    expect(html).not.toContain('Instructions of deleted-agent')
    expect(view({ help: viewer })).not.toContain('Add to memory')
  })

  it('offers AI only when the project sends evidence to it and the person may read output', () => {
    const on = { key: 'DEMO', settings: { evidenceToAi: true } }
    expect(view()).not.toContain('Write it with AI')
    expect(view({ project: on })).toContain('Write it with AI')
    expect(view({ project: on, about: aboutWith({ canReadOutput: false }) })).not.toContain('Write it with AI')
  })

  it('makes a memory item that the API takes, from every kind of mistake', () => {
    for (const kind of RUN_PATTERNS) {
      const draft = draftOf({ kind, subject: `npm\n${'x'.repeat(200)}`, text: 'It failed.' })
      expect(toCreateInput({ ...valuesOf(null), ...draft }).errors, kind).toBeUndefined()
      expect(draft.content).toContain('It failed.')
    }
  })

  it('lists what came back in several runs, with agents and workflows and without people', () => {
    const { seqs, agentSlug, ...same } = again
    void [seqs, agentSlug]
    const runs = Array.from({ length: 7 }, (_, at) => ({ id: uuid(100 + at), seq: at || null, createdAt: TIME }))
    const pattern: RecurringPattern = {
      ...same,
      agentSlugs: ['implementer'],
      harnesses: ['claude-code'],
      workflows: ['Delivery'],
      runs,
    }
    const list = (patterns: RecurringPattern[], count = 50) =>
      renderToStaticMarkup(
        createElement(RecurringPatterns, { projectKey: 'DEMO', list: { runs: count, patterns }, ...HELP }),
      )
    const html = list([pattern])
    expect(html).toContain('in 7 of 50 runs, agent implementer, Claude Code, workflow Delivery')
    expect(html).toContain(`href="/projects/DEMO/recordings/${uuid(101)}?at=1"`)
    expect(html).toContain(`href="/projects/DEMO/recordings/${uuid(100)}"`)
    expect(html).toContain('and 2 more')
    expect(list([])).toContain('No mistake came back')
    expect(list([], 0)).toContain('It needs runs that are over')
  })
})
