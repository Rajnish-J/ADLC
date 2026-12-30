import {
  DebugSessionDetailSchema,
  type Actor,
  type DebugSessionDetail,
  type EvidenceDetail,
  type Project,
} from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { WhyItFailed } from '../workflow/runs/[runId]/WhyItFailed.tsx'
import { SessionView } from './[sessionId]/SessionView.tsx'
import { apiPath, filterOf, isFiltered, missingContent, pagePath, resultOf, whyNotAgain } from './debug.ts'
import { DebugRows, FlakyRows } from './DebugRows.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }))

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const TIME = '2026-12-01T10:01:47.000Z'
const RUN = uuid(1)
const SESSION = uuid(2)
const ME = uuid(3)

const project = (settings: Project['settings'] = {}) => ({ key: 'DEMO', name: 'Demo', settings }) as Project
const actor = (projectRole: Actor['projectRole'], userId = ME): Actor => ({ userId, orgRole: 'member', projectRole })

const DIAGNOSIS: DebugSessionDetail['diagnoses'][number] = {
  id: uuid(4),
  sessionId: SESSION,
  version: 1,
  timeline: [
    { number: 1, source: 'request', at: '2026-12-01T10:01:16.120Z', text: 'POST /pay answered 500', seq: 2 },
    { number: 2, source: 'log', at: '2026-12-01T10:01:46.131Z', text: '<b>timeout</b>', seq: 3 },
  ],
  causes: [
    {
      title: 'The pool is empty',
      explanation: 'It waited 30 seconds.',
      confidence: 'medium',
      evidence: [1, 2],
      nextCheck: 'Is the client released?',
    },
    { title: 'The database is down', explanation: 'x', confidence: 'low', evidence: [2], nextCheck: null },
  ],
  model: null,
  noAiReason: 'not_configured',
  verdict: null,
  rightCause: null,
  ratedBy: null,
  ratedAt: null,
  createdAt: TIME,
}

function detailWith(more: Partial<DebugSessionDetail> = {}, session: object = {}): DebugSessionDetail {
  return DebugSessionDetailSchema.parse({
    session: {
      id: SESSION,
      runId: RUN,
      stepId: 'implement',
      testRunId: uuid(5),
      trigger: 'tests_failed',
      status: 'diagnosed',
      startedBy: ME,
      closedBy: null,
      closedAt: null,
      resolution: null,
      createdAt: TIME,
      updatedAt: TIME,
      ...session,
    },
    run: { workflowName: 'Quick fix', status: 'running', userId: ME },
    story: { key: 'DEMO-7', number: 7, title: 'Pay' },
    testRun: {
      id: uuid(5),
      runId: RUN,
      stepId: 'implement',
      runner: 'vitest',
      name: 'Unit tests',
      command: 'npm test',
      commitSha: null,
      treeHash: null,
      passed: 19,
      failed: 1,
      skipped: 0,
      broken: 0,
      exitCode: 1,
      problem: null,
      isHealthy: false,
      isPartial: false,
      startedAt: '2026-12-01T10:01:10.000Z',
      finishedAt: TIME,
    },
    failure: { name: 'pays', file: 'pay.test.ts' },
    cause: { title: 'The pool is empty', confidence: 'medium' },
    failures: [
      {
        testRunId: uuid(5),
        seq: 0,
        name: 'pays',
        file: 'pay.test.ts',
        line: 27,
        status: 'failed',
        durationMs: 10,
        retries: 0,
        error: 'expected 200',
        stack: null,
        signature: null,
      },
    ],
    diagnoses: [DIAGNOSIS],
    seenBefore: [],
    flaky: [],
    canReadOutput: true,
    canWork: true,
    ...more,
  })
}
const page = (detail: DebugSessionDetail, who = actor('developer'), settings: Project['settings'] = {}) =>
  renderToStaticMarkup(
    createElement(SessionView, { project: project(settings), actor: who, detail, people: { [ME]: 'Ada' } }),
  )

describe('the filters', () => {
  it('take what the API takes, and nothing else', () => {
    const filter = filterOf({ status: 'resolved', story: '7', mine: 'true', run: RUN })
    expect(filter).toEqual({ status: 'resolved', story: 7, mine: true, run: RUN })
    expect(filterOf(Object.fromEntries(new URLSearchParams(pagePath('DEMO', filter).split('?')[1])))).toEqual(filter)
    expect(apiPath('DEMO', filter, SESSION)).toBe(
      `/projects/DEMO/debug/sessions?status=resolved&story=7&mine=true&runId=${RUN}&before=${SESSION}`,
    )
    const none = filterOf({ status: 'open', story: '-1', mine: 'maybe', run: ['x'] })
    expect(isFiltered(none)).toBe(false)
    expect(isFiltered(filterOf({ mine: 'false' }))).toBe(false)
    expect(apiPath('DEMO', none)).toBe('/projects/DEMO/debug/sessions')
  })
})

describe('the list', () => {
  const rows = (sessions: DebugSessionDetail[], more: object = {}) =>
    renderToStaticMarkup(
      createElement(DebugRows, {
        projectKey: 'DEMO',
        sessions,
        nextCursor: null,
        filter: filterOf({}),
        filtered: false,
        isOlder: false,
        ...more,
      }),
    )

  it('says what failed, why, for which story, and how sure that is in words', () => {
    const html = rows([detailWith()])
    for (const text of [
      `href="/projects/DEMO/debug/${SESSION}"`,
      'pays',
      'The pool is empty',
      'medium confidence',
      'to look at',
      '1 of 20 tests failed',
      'DEMO-7 Pay',
    ]) {
      expect(html).toContain(text)
    }
  })

  it('leads to older ones with the same filter', () => {
    const html = rows([detailWith()], { nextCursor: SESSION, filter: filterOf({ status: 'diagnosed' }) })
    expect(html).toContain(`href="/projects/DEMO/debug?status=diagnosed&amp;before=${SESSION}"`)
    expect(rows([detailWith()], { nextCursor: SESSION })).toContain(`href="/projects/DEMO/debug?before=${SESSION}"`)
  })

  it('says why it is empty', () => {
    expect(rows([])).toContain('Nothing has failed yet')
    expect(rows([], { filtered: true })).toContain('No failure matches')
  })

  it('shows the numbers of a flaky test', () => {
    const test = { runner: 'vitest' as const, file: 'pay.test.ts', name: 'pays', runs: 20, failed: 3 }
    const tests = [{ ...test, since: '2026-12-12T08:00:00.000Z', lastSeen: '2026-12-20T08:00:00.000Z' }]
    const html = renderToStaticMarkup(createElement(FlakyRows, { tests }))
    expect(html).toContain('failed in 3 of 20 runs on unchanged code, first on 2026-12-12')
    expect(renderToStaticMarkup(createElement(FlakyRows, { tests: [] }))).toContain('No flaky tests')
  })
})

describe('a session', () => {
  it('has the causes with their evidence, and what can be done', () => {
    const html = page(detailWith())
    for (const text of [
      '1. The pool is empty',
      'medium confidence',
      'low confidence',
      'aria-label="Evidence 2 for cause 1"',
      'To be sure: ',
      'This was the cause',
      'None of these was the cause',
      'Solved',
      'Dismiss',
      `href="/projects/DEMO/workflow/runs/${RUN}"`,
      `href="/projects/DEMO/recordings/${RUN}"`,
      'vscode://adlc.adlc-extension/tests?project=DEMO',
      'It did not answer',
      'This failure is new in this project.',
      '10:01:46.131 UTC',
    ]) {
      expect(html).toContain(text)
    }
    expect(html).not.toContain('<b>timeout')
  })

  it('opens the recording at the test that failed', () => {
    const timeline = [
      ...DIAGNOSIS.timeline,
      { number: 3, source: 'test' as const, at: TIME, text: 'pays failed', seq: 41 },
    ]
    const html = page(detailWith({ diagnoses: [{ ...DIAGNOSIS, timeline }] }))
    expect(html).toContain(`href="/projects/DEMO/recordings/${RUN}?at=41"`)
  })

  it('names the source of a line once', () => {
    const [request, log] = DIAGNOSIS.timeline
    const timeline = [request!, { ...log!, text: 'server log: Error: timeout' }]
    const html = page(detailWith({ diagnoses: [{ ...DIAGNOSIS, timeline }] }))
    expect(html).toMatch(/\[1\] request: <\/span>POST \/pay/)
    expect(html).toMatch(/\[2\] <\/span>server log: Error: timeout/)
  })

  it('says when there was no AI, and which sources are silent', () => {
    expect(page(detailWith())).toContain('No AI analysis: no AI provider is set up.')
    expect(page(detailWith())).toContain('Nothing from: test, browser console, command, health check, changed file.')
    const withModel = { ...DIAGNOSIS, model: 'm', noAiReason: null }
    expect(page(detailWith({ diagnoses: [withModel] }))).not.toContain('No AI analysis')
  })

  it('says why there is no diagnosis', () => {
    const none = { diagnoses: [], cause: null }
    expect(page(detailWith(none, { status: 'diagnosing' }))).toContain('as soon as it is there')
    expect(page(detailWith(none))).toContain('was deleted together with the evidence')
    const hidden = page(detailWith({ ...none, canReadOutput: false, canWork: false }), actor('viewer'))
    expect(hidden).toContain('You can see that it failed, but not why')
    expect(hidden).not.toMatch(/This was the cause|Dismiss|Look for the cause/)
  })

  it('says why the errors are missing', () => {
    const failures = detailWith().failures.map((one) => ({ ...one, error: null }))
    const extended = { evidenceCapture: 'extended' }
    expect(page(detailWith({ failures }))).toContain('This project records only facts')
    expect(page(detailWith({ failures }), actor('developer'), extended)).toContain('or they were deleted')
    expect(page(detailWith())).not.toContain('This project records only facts')
  })

  it('shows what is known from before', () => {
    const before = { sessionId: uuid(9), workflowName: 'Fix', createdAt: TIME, closedAt: TIME }
    const html = page(
      detailWith({
        seenBefore: [
          { ...before, status: 'resolved', resolution: 'Released it.', story: { key: 'DEMO-2', title: 'Cart' } },
        ],
      }),
    )
    for (const text of [`href="/projects/DEMO/debug/${uuid(9)}"`, 'DEMO-2 Cart', 'Released it.']) {
      expect(html).toContain(text)
    }
  })

  it('that is closed keeps its rating and its solution, and nothing else can be done', () => {
    const rated = { ...DIAGNOSIS, verdict: 'right' as const, rightCause: 0 }
    const closed = { status: 'resolved', closedBy: ME, closedAt: TIME, resolution: 'Released it.' }
    const html = page(detailWith({ diagnoses: [rated] }, closed))
    expect(html).toContain('Solved by Ada')
    expect(html).toContain('this was the cause')
    expect(html).toContain('Take the rating back')
    expect(html).not.toMatch(/Look for the cause again|>Dismiss</)
  })

  it('runs its tests again only for a run that goes on, by the person who started it', () => {
    expect(whyNotAgain('running', true)).toBeNull()
    expect(whyNotAgain('awaiting_approval', true)).toBeNull()
    expect(whyNotAgain('failed', true)).toContain('The run is over')
    expect(whyNotAgain('running', false)).toContain('Only the person who started the run')
    expect(page(detailWith(), actor('lead', uuid(8)))).not.toContain('vscode://')
  })
})

describe('a piece of evidence', () => {
  const [line] = DIAGNOSIS.timeline
  const missing = (more: Partial<EvidenceDetail>) =>
    missingContent({ evidence: line!, content: null, kind: null, status: null, truncated: false, ...more })

  it('says why it has no content', () => {
    expect(missing({ content: 'x', kind: 'log', status: 'kept' })).toBeNull()
    expect(missing({ status: 'withheld', kind: 'log' })).toContain('could hold secrets')
    expect(missing({ status: 'expired', kind: 'log' })).toContain('was deleted at its end date')
    // The people of the project deleted it, and the event still says that it was kept.
    expect(missing({ status: 'kept', kind: 'log' })).toContain('was deleted')
    expect(missing({})).toContain('Only the fact was recorded')
    expect(missing({ evidence: { ...line!, seq: null } })).toContain('no more than the line above')
  })
})

describe('a run', () => {
  const show = (sessions: DebugSessionDetail[], who: Actor, status: 'failed' | 'running' = 'failed') =>
    renderToStaticMarkup(
      createElement(WhyItFailed, { projectKey: 'DEMO', actor: who, run: { id: RUN, status, userId: ME }, sessions }),
    )

  it('leads to its most likely cause with one click', () => {
    const html = show([detailWith()], actor('viewer'))
    expect(html).toMatch(new RegExp(`href="/projects/DEMO/debug/${SESSION}"[^>]*>The pool is empty</a>`))
  })

  it('that failed without a session lets those who may work on it ask', () => {
    expect(show([], actor('developer'))).toContain('Find out why it failed')
    expect(show([], actor('viewer'))).toBe('')
    expect(show([], actor('developer', uuid(8)))).toBe('')
    expect(show([], actor('lead'), 'running')).toBe('')
  })
})

it.each([
  [{ failed: 2, broken: 1 }, '2 of 21 tests failed, 1 file could not be loaded'],
  [{ passed: 0, failed: 1 }, '1 of 1 test failed'],
  [{ failed: 0, problem: 'No report.' }, 'There are no results'],
  [{ failed: 0, exitCode: 2 }, 'The tests did not pass'],
  [{ failed: 0, exitCode: 0 }, '19 tests passed'],
])('sums a test run up: %o', (more, text) => {
  expect(resultOf({ ...detailWith().testRun!, ...more })).toBe(text)
})
