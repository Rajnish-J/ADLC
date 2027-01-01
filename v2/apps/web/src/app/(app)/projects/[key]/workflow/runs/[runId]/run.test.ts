import {
  ApproveRunInputSchema,
  CONTEXT_MISSING,
  RUN_END_STEP_ID,
  RUN_EVENT_TYPES,
  type Actor,
  type Member,
  type PendingApproval,
  type Run,
  type RunChanges,
  type RunDetail,
  type RunEvaluation,
  type RunEvent,
  type RunStep,
} from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { duration } from '../../../../../../../lib/format.ts'
import { decisionOn, mayAnswer } from './ApprovalCard.tsx'
import {
  describeChange,
  describeContext,
  describeEvent,
  describePatch,
  describeTokens,
  evaluationsByStep,
  timeline,
} from './run.ts'
import { RunView } from './RunView.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {} }) }))

const at = (time: string) => `2026-12-22T${time}.000Z`
const step = (values: Partial<RunStep> = {}) =>
  ({
    stepId: 'plan-1',
    seq: 0,
    nodeId: 'plan',
    kind: 'agent',
    label: 'Plan',
    status: 'succeeded',
    agentSlug: 'planner',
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
    startedAt: at('09:00:00'),
    finishedAt: at('09:01:05'),
    ...values,
  }) as RunStep
const event = (values: Partial<RunEvent> = {}) =>
  ({ seq: 0, at: at('09:00:00'), type: 'step.started', summary: 'Plan', data: {}, ...values }) as RunEvent
const verdict = (values: Partial<RunEvaluation> = {}) =>
  ({
    stepId: 'gate-2',
    evaluator: 'code_security',
    score: 3,
    threshold: 4,
    pass: false,
    required: true,
    reason: 'A token is in the log.',
    data: {},
    ...values,
  }) as RunEvaluation
const pending: PendingApproval = {
  stepId: 'ask-3',
  kind: 'approval',
  question: 'Ready to merge?',
  context: '<b>Done</b>',
}

const run = (values: Partial<Run> = {}) =>
  ({
    id: 'r1',
    workflowId: 'w1',
    workflowVersion: 2,
    workflowName: 'Delivery',
    specSnapshot: { nodes: [{ id: 'plan', kind: 'trigger', label: 'Plan', data: {} }], edges: [] },
    status: 'running',
    userId: 'ada',
    harness: 'claude-code',
    model: null,
    prompt: null,
    pendingApproval: null,
    error: null,
    tokensIn: 10,
    tokensOut: 20,
    createdAt: at('09:00:00'),
    startedAt: at('09:00:00'),
    finishedAt: null,
    ...values,
  }) as unknown as Run

const actor = (projectRole: Actor['projectRole']): Actor => ({ userId: 'me', orgRole: 'member', projectRole })
const members = [{ user: { id: 'ada', displayName: 'Ada' }, role: 'owner' }] as Member[]
const view = (detail: Partial<RunDetail> = {}, role: Actor['projectRole'] = 'lead') =>
  renderToStaticMarkup(
    createElement(RunView, {
      projectKey: 'DEMO',
      actor: actor(role),
      story: null,
      debugSessions: [],
      members,
      detail: {
        run: run(),
        steps: [],
        events: [],
        eventsTruncated: false,
        evaluations: [],
        changes: null,
        contexts: [],
        feedback: { up: 0, down: 0, comments: [], mine: null },
        policyResults: [],
        environmentWait: null,
        ...detail,
      },
    }),
  )

it('says so when nothing has happened yet', () => {
  const html = view({ run: run({ status: 'requested', startedAt: null }) })
  for (const text of ['Waiting for a VS Code window', 'No step has started yet.', 'Nothing has happened yet.']) {
    expect(html).toContain(text)
  }
  for (const text of ['Evaluations', 'Changes', 'Approve']) expect(html).not.toContain(text)
})

it('shows every part of a run', () => {
  const html = view({
    run: run({ status: 'failed', error: 'The gate failed.', finishedAt: at('10:05:00'), prompt: 'Fix the login' }),
    steps: [
      step({
        plan: 'First look',
        output: '<script>alert(1)</script>',
        skills: ['testing'],
        skillsUsed: [{ slug: 'security', evidence: 'observed' }],
        changedFiles: ['src/a.ts'],
        approval: { approved: false, comment: 'Too big', decidedBy: 'ada' },
        toolCalls: 4,
      }),
      step({
        stepId: 'gate-2',
        seq: 1,
        kind: 'gate',
        label: 'Quality',
        status: 'blocked',
        gatePass: false,
        gateReason: 'Unsafe',
      }),
    ],
    events: [event()],
    eventsTruncated: true,
    evaluations: [verdict(), verdict({ evaluator: 'coherence', pass: true, score: null, required: false })],
    changes: {
      runId: 'r1',
      branch: 'fix/login',
      baseSha: null,
      headSha: null,
      files: [
        {
          path: 'src/a.ts',
          oldPath: null,
          status: 'type_changed',
          additions: 3,
          deletions: 1,
          binary: false,
          excluded: false,
        },
      ],
      additions: 3,
      deletions: 1,
      commits: [{ sha: 'abcdef1234', message: 'Fix login\n\nBody', committedAt: null }],
      patch: 'SECRET PATCH',
      patchTruncated: false,
      filesTruncated: false,
      patchExpiresAt: null,
      updatedAt: at('10:05:00'),
    },
  })
  for (const text of [
    'Delivery</h2>',
    '>failed<',
    'The gate failed.',
    'Fix the login',
    'Rejected by Ada: Too big',
    '&lt;script&gt;alert(1)&lt;/script&gt;',
    'First look',
    '>testing<',
    '>security used<',
    '4 tool calls',
    '1 min 5 s',
    '1 h 5 min',
    'Unsafe',
    'code security',
    '3, needs 4',
    '(advisory)',
    'A token is in the log.',
    'Only the latest 1 events are shown.',
    'Step started, Plan',
    ', on branch fix/login',
    'What changed in the files',
    'SECRET PATCH',
    'type changed, +3 −1',
    'abcdef1</span> Fix login<',
    'Ada, 2026-12-22 09:00 UTC',
    '10 in, 20 out',
    'href="/projects/DEMO/workflow/w1"',
  ]) {
    expect(html).toContain(text)
  }
  expect(html).not.toContain('<script>')
})

it('links the story, and names people who left', () => {
  const html = renderToStaticMarkup(
    createElement(RunView, {
      projectKey: 'DEMO',
      actor: actor('viewer'),
      story: { key: 'DEMO-4', number: 4, title: 'Login' },
      debugSessions: [],
      members: [],
      detail: {
        run: run(),
        steps: [],
        events: [],
        eventsTruncated: false,
        evaluations: [],
        changes: null,
        contexts: [],
        feedback: { up: 0, down: 0, comments: [], mine: null },
        policyResults: [],
        environmentWait: null,
      },
    }),
  )
  expect(html).toContain('href="/projects/DEMO/stories/4"')
  expect(html).toContain('someone who is not a member now')
  expect(view({ run: run({ userId: null, workflowId: null }) })).toContain('a removed user')
})

it('says what a step got as its context, or why it had none', () => {
  const given = { stepId: 'work-1', purpose: 'implement', packageId: 'p1', pieces: 12, tokens: 7900 } as const
  expect(describeContext({ ...given, changed: 2, missing: null })).toBe(
    'Context to do it: 12 pieces, about 7900 tokens. 2 of them had changed on the computer.',
  )
  const none = { stepId: 'work-1', purpose: 'plan', packageId: null, pieces: 0, tokens: 0, changed: 0 } as const
  const reasons = CONTEXT_MISSING.map((missing) => describeContext({ ...none, missing }))
  expect(reasons[0]).toBe('Started to plan without context, because the code of the project is not in the index yet.')
  expect(new Set(reasons).size).toBe(CONTEXT_MISSING.length)
  const html = view({ steps: [step()], contexts: [{ ...given, stepId: step().stepId, changed: 0, missing: null }] })
  expect(html).toContain('Context to do it: 12 pieces')
  expect(html).toContain('href="/projects/DEMO/context?package=p1')
  expect(view({ steps: [step()], contexts: [{ ...given, stepId: 'other', changed: 0, missing: null }] })).not.toContain(
    'Context to do it',
  )
})

it('has one place for what Insights knows about the run', () => {
  const html = view()
  const part = html.slice(
    html.indexOf('<section aria-label="Insights"'),
    html.indexOf('<section aria-label="Timeline"'),
  )
  for (const path of ['debug', 'context', 'recordings', 'quality']) {
    expect(part).toContain(`href="/projects/DEMO/${path}?run=${run().id}"`)
  }
  // An environment does not belong to a run.
  expect(part).not.toContain('/environments')
})

it('leads to the recording, of the run and of each step', () => {
  const [html, empty] = [view({ steps: [step()], events: [event()] }), view()]
  const { runId, stepId } = step()
  expect(html).toContain(`href="/projects/DEMO/recordings/${run().id}"`)
  expect(html).toContain(`href="/projects/DEMO/recordings/${runId}?step=${stepId}"`)
  expect(empty).not.toContain('Open the recording')
  const again = view({ run: run({ parentRunId: 'r0' }), events: [event()] })
  expect(again).toContain(`href="/projects/DEMO/recordings/compare?a=r0&amp;b=${run().id}"`)
})

const waiting = {
  run: run({ status: 'awaiting_approval', pendingApproval: pending }),
  steps: [step({ stepId: 'ask-3', nodeId: 'plan', kind: 'approval', status: 'running', finishedAt: null })],
}

it.each<[Actor['projectRole'], boolean]>([
  ['owner', true],
  ['lead', true],
  ['developer', false],
  ['viewer', false],
])('shows a %s the question, and the answers: %s', (role, may) => {
  const html = view(waiting, role)
  for (const text of ['Ready to merge?', '&lt;b&gt;Done&lt;/b&gt;', '>waiting<']) expect(html).toContain(text)
  for (const text of ['>Approve<', '>Reject<', '<textarea']) expect(html.includes(text)).toBe(may)
  expect(html.includes('Waiting for a lead')).toBe(!may)
})

it('sends the step that is on the screen, and a comment only when there is one', () => {
  expect(decisionOn(pending, true, ' ')).toEqual({ stepId: 'ask-3', kind: pending.kind, approved: true })
  const rejected = decisionOn(pending, false, ' Too big ')
  expect(rejected).toEqual({ stepId: 'ask-3', kind: pending.kind, approved: false, comment: 'Too big' })
  expect(ApproveRunInputSchema.safeParse(rejected).success).toBe(true)
})

describe('a question about a rule', () => {
  const asked = (answeredBy: PendingApproval['answeredBy'], stepId = 'build-1'): PendingApproval => ({
    stepId,
    kind: 'policy',
    question: '"Build" did something that needs approval. Go on?',
    context: 'Rule of the project\n- db/1.sql',
    answeredBy,
  })
  const actor = (projectRole: Actor['projectRole'], userId = 'me'): Actor => ({
    userId,
    orgRole: 'member',
    projectRole,
  })

  it('is answered by the person who started the run only when just their own rules ask', () => {
    expect(mayAnswer(actor('developer'), asked('starter'), 'me')).toBe(true)
    expect(mayAnswer(actor('developer'), asked('starter'), 'another')).toBe(false)
    expect(mayAnswer(actor('developer'), asked('lead'), 'me')).toBe(false)
    expect(mayAnswer(actor('developer'), asked(undefined), 'me')).toBe(false)
    expect(mayAnswer(actor('developer'), { ...asked('starter'), kind: 'plan' }, 'me')).toBe(false)
    // Someone who may not work on the project any more.
    expect(mayAnswer(actor('viewer'), asked('starter'), 'me')).toBe(false)
    expect(mayAnswer(actor('lead', 'lead'), asked('starter'), 'me')).toBe(true)
  })

  const show = (pendingApproval: PendingApproval, role: Actor['projectRole']) =>
    view({ ...waiting, run: run({ status: 'awaiting_approval', pendingApproval }) }, role)

  it('says what was found, who decides, and how long an approval holds', () => {
    const html = show(asked('lead'), 'lead')
    for (const text of ['A rule needs your decision', 'What the rules found', 'db/1.sql', 'the run asks again']) {
      expect(html).toContain(text)
    }
    expect(show(asked('lead'), 'viewer')).toContain('Waiting for a lead, an owner or an org admin')
    expect(show(asked('starter'), 'viewer')).toContain('Waiting for the person who started the run')
    // At the end of a run there is no more work that could change them.
    expect(show(asked('lead', RUN_END_STEP_ID), 'lead')).not.toContain('the run asks again')
  })
})

it.each(RUN_EVENT_TYPES)('describes %s', (type) => {
  const text = describeEvent(event({ type, summary: null, tool: 'Read', path: 'a.ts' }))
  expect(text).toMatch(/^[A-Z][a-z ]+, Read, a\.ts$/)
})

it('says how a piece of evidence ended, and what became of its output', () => {
  const content = { status: 'kept', artifactId: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33', kind: 'output' }
  const say = (type: RunEvent['type'], summary: string | null, data: RunEvent['data']) =>
    describeEvent(event({ type, summary, data }))
  const failed = (values: object) =>
    say('command.finished', 'npm test', { exitCode: 1, content: { ...content, truncated: false, ...values } })
  expect(failed({})).toBe('Command ended, npm test, exit code 1, output recorded')
  expect(failed({ truncated: true })).toBe('Command ended, npm test, exit code 1, output recorded, cut in the middle')
  expect(failed({ truncated: true, status: 'expired' })).toBe(
    'Command ended, npm test, exit code 1, output deleted at its end date',
  )
  expect(failed({ artifactId: null, status: 'withheld' })).toContain('left out, because it could hold secrets')
  expect(say('command.finished', null, { exitCode: null })).toBe('Command ended, stopped before it ended')
  expect(say('test.finished', 'adds', { result: 'failed' })).toBe('Test ended, adds, failed')
  expect(say('browser.request', 'GET /a', { status: 500 })).toBe('Browser request failed, GET /a, status 500')
  expect(say('evidence.deleted', null, {})).toBe('The evidence of this run was deleted')
})

it('says what a request to a model took, and what nobody counted', () => {
  const say = (data: RunEvent['data']) => describeEvent(event({ type: 'usage', summary: 'big', data }))
  expect(say({ tokensIn: 1200, tokensOut: 40 })).toBe('Model asked, big, 1200 tokens in, 40 tokens out')
  expect(say({})).toBe('Model asked, big')
  const steps = (...counts: (number | null)[]) =>
    counts.map((tokensIn) => ({ kind: 'agent', status: 'succeeded', tokensIn }) as RunStep)
  expect(describeTokens({ tokensIn: 0, tokensOut: 0 }, steps(null))).toBe('Not reported')
  expect(describeTokens({ tokensIn: 5, tokensOut: 2 }, steps(5))).toBe('5 in, 2 out')
  expect(describeTokens({ tokensIn: 5, tokensOut: 2 }, steps(5, null))).toBe(
    '5 in, 2 out, without the steps that do not report them',
  )
})

it('says how a file changed, and why its content is not there', () => {
  const file = { path: 'a', oldPath: null, status: 'type_changed', additions: 2, deletions: 1 } as const
  expect(describeChange({ ...file, binary: false, excluded: false })).toBe('type changed, +2 −1')
  expect(describeChange({ ...file, binary: true, excluded: true })).toMatch(
    /binary, content left out, because it could/,
  )

  const now = new Date(at('09:00:00'))
  const about = (values: Partial<RunChanges>) =>
    describePatch({ patch: null, patchTruncated: false, patchExpiresAt: null, ...values } as RunChanges, now)
  expect(about({})).toBeNull()
  expect(about({ patch: 'x' })).toBeNull()
  expect(about({ patchTruncated: true })).toContain('too long to record')
  expect(about({ patch: 'x', patchTruncated: true })).toContain('too long')
  expect(about({ patchExpiresAt: at('08:00:00') })).toContain('deleted at its end date')
  expect(about({ patchExpiresAt: at('10:00:00') })).toContain('Developers, leads and owners')
})

it('groups verdicts by step, and keeps a gate that has none', () => {
  const steps = [step(), step({ stepId: 'gate-2', gatePass: false }), step({ stepId: 'gate-3', gatePass: true })]
  const groups = evaluationsByStep(steps, [verdict(), verdict({ evaluator: 'coherence' })])
  expect(groups.map(({ step, evaluations }) => [step.stepId, evaluations.length])).toEqual([
    ['gate-2', 2],
    ['gate-3', 0],
  ])
})

it('lays the steps out in time', () => {
  const bars = timeline([
    step({ startedAt: at('09:00:00'), finishedAt: at('09:01:00') }),
    step({ stepId: 'b', startedAt: at('09:01:00'), finishedAt: at('09:04:00') }),
    step({ stepId: 'c', startedAt: at('09:03:00'), finishedAt: null }),
    step({ stepId: 'd', startedAt: null, finishedAt: null }),
  ])
  expect(bars.map(({ left, width }) => [left, width])).toEqual([
    [0, 25],
    [25, 75],
    [75, 25],
  ])
  // One step without any time.
  expect(timeline([step({ finishedAt: at('09:00:00') })])).toMatchObject([{ left: 0, width: 0 }])
  expect(timeline([])).toEqual([])
})

it.each([
  ['09:00:00', '0 s'],
  ['09:00:59', '59 s'],
  ['09:02:05', '2 min 5 s'],
  ['11:30:59', '2 h 30 min'],
  ['08:00:00', '0 s'],
])('says how long it took until %s: %s', (to, expected) => {
  expect(duration(at('09:00:00'), at(to))).toBe(expected)
})

it('offers to open a waiting run in VS Code, to the person who started it', () => {
  const link = 'href="vscode://adlc.adlc-extension/run?project=DEMO&amp;run=r1"'
  const mine = { status: 'requested', userId: 'me', startedAt: null } as const
  expect(view({ run: run(mine) })).toContain(link)
  expect(view({ run: run({ ...mine, userId: 'ada' }) })).not.toContain('vscode://')
  expect(view({ run: run({ ...mine, status: 'running' }) })).not.toContain('vscode://')
})

it('asks what people think once the run is over, and shows what others wrote', () => {
  const feedback = {
    up: 1,
    down: 2,
    comments: [{ rating: -1 as const, comment: 'It removed a <b>test</b>.' }],
    mine: null,
  }
  expect(view({ feedback })).not.toContain('Was this run good?')
  expect(view({ run: run({ status: 'cancelled' }), feedback })).not.toContain('Was this run good?')
  const asked = view({ run: run({ status: 'completed' }), feedback }, 'viewer')
  expect(asked).toContain('1 good, 2 not good')
  expect(asked).toContain('It removed a &lt;b&gt;test&lt;/b&gt;.')
  expect(asked).not.toContain('aria-pressed="true"')
  // The comment comes after the thumb.
  expect(asked).not.toContain('Save comment')
  const mine = { rating: -1 as const, comment: 'Slow' }
  const answered = view({ run: run({ status: 'failed' }), feedback: { ...feedback, mine } })
  expect(answered.match(/aria-pressed="true"/g)).toHaveLength(1)
  expect(answered).toContain('>Slow</textarea>')
  expect(answered).toContain('Save comment')
})
