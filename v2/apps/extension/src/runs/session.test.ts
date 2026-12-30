import type { CreateMemoryInput, NextAssignmentInput, SubmitAssignmentInput } from '@adlc/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlatformError } from '../platform/client.js'
import { FakeRun, uuid, type FakeStep } from '../testing/runs.js'
import { toolText } from './brief.js'
import { explainToHarness, RunSession, type SessionClient, type SessionOptions } from './session.js'

const WINDOW = 'window-0001'
const NEVER = new AbortController().signal
const sessions: RunSession[] = []
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()))

function setUp(steps: FakeStep[], options: Partial<SessionOptions> = {}) {
  const fake = new FakeRun(steps)
  fake.claim(WINDOW)
  const memory: CreateMemoryInput[] = []
  const broken = { next: null as Error | null, submit: null as Error | null }
  const client = {
    run: async () => fake.detail(),
    nextAssignment: vi.fn(async (_key: string, _run: string, { clientId, harness }: NextAssignmentInput) => {
      if (broken.next) throw broken.next
      return fake.next(clientId, harness)
    }),
    submitAssignment: async (_key: string, _run: string, id: string, input: SubmitAssignmentInput) => {
      fake.submit(id, input)
      if (broken.submit) throw broken.submit
    },
    searchMemory: async (_key: string, q: string) => ({
      results:
        q === 'none' ? [] : [{ item: { title: 'Cache', kind: 'decision', scope: 'project', content: 'Use it.' } }],
    }),
    addMemory: async (_key: string, input: CreateMemoryInput) => void memory.push(input),
  } as unknown as SessionClient
  const host = {
    open: vi.fn(async () => {}),
    offerReview: vi.fn(),
    offerContinue: vi.fn(),
    offerFiles: vi.fn(),
    ended: vi.fn(),
    closed: vi.fn(),
  }
  const session = new RunSession({
    run: fake.run,
    projectKey: 'DEMO',
    clientId: WINDOW,
    firstHarness: 'claude-code',
    call: (work) => work(client),
    materials: { prepare: async () => ({ agentFile: '.adlc/a.md', skills: [{ slug: 'tdd', file: '.adlc/s.md' }] }) },
    host,
    ...options,
    times: {
      waitMs: 30,
      pollMs: 5,
      tickMs: 10,
      contactMs: 40,
      quietMs: 40,
      graceMs: 60,
      lastAnswerMs: 5,
      ...options.times,
    },
  })
  sessions.push(session)
  const step = async (harness: string) => {
    const turn = await session.next(harness, NEVER)
    if (turn.kind !== 'step') throw new Error(`${harness} got ${turn.kind}`)
    return turn.assignment
  }
  return { fake, session, host, client, memory, broken, step }
}

describe('a run', () => {
  it('goes from plan to approval to work, to another harness and back, to the end', async () => {
    const { fake, session, host, step } = setUp([
      { harness: 'claude-code', needsApproval: true },
      { harness: 'copilot' },
      { harness: 'claude-code' },
    ])
    await session.start()
    expect(host.open.mock.calls).toEqual([['claude-code']])

    const plan = await step('claude-code')
    expect(plan).toMatchObject({ phase: 'plan', task: 'Fix the login.' })
    // It is given again until its result is in.
    expect(await step('claude-code')).toEqual(plan)
    await session.submitPlan('claude-code', plan.id, 'My plan')

    expect(await session.next('claude-code', NEVER)).toMatchObject({ kind: 'wait', runStatus: 'awaiting_approval' })
    await session.refresh()
    await session.refresh()
    expect(host.offerReview).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ context: 'My plan' }))

    const work = session.next('claude-code', NEVER)
    fake.approve()
    void session.refresh()
    expect(await work).toMatchObject({ kind: 'step', assignment: { phase: 'execute', approvedPlan: 'My plan' } })
    await session.complete('claude-code', { assignmentId: uuid(101), summary: 'Fixed' })

    expect(await session.next('claude-code', NEVER)).toEqual({ kind: 'handoff', to: 'copilot' })
    // It asks again, although it was told to stop. The other one is not opened twice.
    expect(await session.next('claude-code', NEVER)).toEqual({ kind: 'handoff', to: 'copilot' })
    expect(host.open.mock.calls).toEqual([['claude-code'], ['copilot']])

    const second = await step('copilot')
    expect(second).toMatchObject({ phase: 'plan', task: 'Fixed' })
    await session.submitPlan('copilot', second.id, 'Plan 2')
    await session.complete('copilot', { assignmentId: (await step('copilot')).id, summary: 'Reviewed' })
    expect(await session.next('copilot', NEVER)).toEqual({ kind: 'handoff', to: 'claude-code' })
    expect(host.open.mock.calls.at(-1)).toEqual(['claude-code'])

    await session.submitPlan('claude-code', (await step('claude-code')).id, 'Plan 3')
    await session.complete('claude-code', { assignmentId: (await step('claude-code')).id, summary: 'Released' })
    expect(await session.next('claude-code', NEVER)).toEqual({ kind: 'done', runStatus: 'completed' })
    expect(host.ended).toHaveBeenCalledExactlyOnceWith('completed')
    await vi.waitFor(() => expect(host.closed).toHaveBeenCalledOnce())
    expect(fake.submitted.every(({ input }) => input.clientId === WINDOW)).toBe(true)
  })

  it('opens the harness of the first step, also when that is not the one of the run', async () => {
    const { session, host } = setUp([{ harness: 'copilot' }])
    await session.start()
    expect(host.open.mock.calls).toEqual([['copilot']])
  })

  it('that was going on before a restart asks before it opens a harness', async () => {
    const { session, host, step } = setUp([{ harness: 'claude-code' }], { isResumed: true })
    await session.start()
    expect(host.open).not.toHaveBeenCalled()
    expect(host.offerContinue).toHaveBeenCalledExactlyOnceWith('claude-code')
    // The harness still knows the step from before.
    const { id } = await step('claude-code')
    await session.submitPlan('claude-code', id, 'Plan')
    await session.reopen('claude-code')
    expect(host.open.mock.calls).toEqual([['claude-code']])
  })

  it('tells when it was cancelled elsewhere, and closes even if no harness asks', async () => {
    const { fake, session, host } = setUp([{ harness: 'claude-code' }])
    await session.start()
    fake.end('cancelled')
    await session.refresh()
    expect(host.ended).toHaveBeenCalledExactlyOnceWith('cancelled')
    expect(session.isEnded).toBe(true)
    await vi.waitFor(() => expect(host.closed).toHaveBeenCalledOnce())
  })
})

describe('results', () => {
  it('go in for the right step and phase only', async () => {
    const { fake, session, step } = setUp([{ harness: 'claude-code' }])
    const { id } = await step('claude-code')
    await expect(session.submitPlan('claude-code', uuid(999), 'x')).rejects.toThrow('not your current step')
    await expect(session.complete('claude-code', { assignmentId: id, summary: 'x' })).rejects.toThrow('a plan first')
    await expect(session.complete('claude-code', { assignmentId: id })).rejects.toThrow('Give a summary')
    await expect(session.complete('claude-code', { assignmentId: id, summary: 'x', error: 'y' })).rejects.toThrow()
    await expect(session.submitPlan('copilot', id, 'x')).rejects.toThrow('not your current step')
    expect(fake.submitted).toEqual([])
    await session.submitPlan('claude-code', id, 'Plan')
    await expect(session.submitPlan('claude-code', id, 'Plan')).rejects.toThrow('handed in already')
    await expect(session.submitPlan('claude-code', (await step('claude-code')).id, 'x')).rejects.toThrow('already')
  })

  it('can say that a step cannot be done, also instead of a plan', async () => {
    const { fake, session, step } = setUp([{ harness: 'claude-code' }])
    await session.complete('claude-code', { assignmentId: (await step('claude-code')).id, error: 'No access.' })
    expect(fake.submitted[0]!.input).toMatchObject({ error: 'No access.' })
    expect(fake.run.status).toBe('failed')
  })

  it('are handed in once when an answer gets lost', async () => {
    const { fake, session, step, broken } = setUp([{ harness: 'claude-code' }])
    const { id } = await step('claude-code')
    broken.submit = new PlatformError('unreachable', 'It does not answer.')
    await expect(session.submitPlan('claude-code', id, 'Plan')).rejects.toThrow('does not answer')
    broken.submit = null
    // The harness words it differently the second time. The first one counts.
    await session.submitPlan('claude-code', id, 'My plan')
    expect(fake.submitted.map(({ input }) => input.plan)).toEqual(['Plan'])
  })

  it('hold what the harness says it did, and what was seen', async () => {
    const reset = vi.fn()
    const current = { toolCalls: 7, changedFiles: ['a.ts'], skills: ['tdd'] }
    const { fake, session, step } = setUp([{ harness: 'claude-code' }], { activityOf: () => ({ current, reset }) })
    await session.submitPlan('claude-code', (await step('claude-code')).id, 'Plan')
    expect(reset).not.toHaveBeenCalled()
    await session.complete('claude-code', {
      assignmentId: (await step('claude-code')).id,
      summary: 'Done',
      skillsUsed: ['tdd', 'review', 'Not a slug!'],
      changedFiles: ['src\\b.ts', 'a.ts'],
    })
    expect(fake.submitted[1]!.input).toEqual({
      clientId: WINDOW,
      output: 'Done',
      toolCalls: 7,
      changedFiles: ['a.ts', 'src/b.ts'],
      skillsUsed: [
        { slug: 'tdd', evidence: 'observed' },
        { slug: 'review', evidence: 'declared' },
      ],
    })
    expect(reset).toHaveBeenCalledOnce()
  })
})

it('a step that a gate asked for says why, after the plan', async () => {
  const { step } = setUp([{ harness: 'claude-code', toolGroups: ['run', 'debug'] }])
  const assignment = { ...(await step('claude-code')), approvedPlan: 'Plan', findings: 'A gate sent the run back.' }
  const text = toolText({ kind: 'step', assignment, material: { agentFile: null, skills: [] } })
  expect(text).toMatch(/Approved plan\s+Plan\s+## Why you got this step\s+A gate sent the run back\./)
})

it('a step says which rules hold, and whose guidelines are whose', async () => {
  const { step } = setUp([{ harness: 'claude-code' }])
  const given = await step('claude-code')
  const say = (more: Partial<typeof given>) =>
    toolText({ kind: 'step', assignment: { ...given, ...more }, material: { agentFile: null, skills: [] } })
  // The one that holds everywhere, also when an older platform tells nothing.
  expect(say({})).toMatch(/## Rules\s+- Never put a password, key or token into a file\. Otherwise the run stops\.\n\n/)
  expect(say({})).not.toContain('Guidelines')
  const rule = { id: uuid(7), kind: 'protected_paths' as const, paths: ['db/'] }
  const text = say({
    rules: [
      { layer: 'project', rule: { ...rule, effect: 'approval' }, exceptions: ['db/seed.sql'] },
      { layer: 'person', rule: { ...rule, paths: ['docs/'], effect: 'note' } },
    ],
    guidelines: { project: 'Write tests first.', person: 'Keep it short.' },
  })
  expect(text).toContain('- Do not change db/. Not for db/seed.sql. Otherwise a person has to approve it.')
  expect(text).not.toContain('docs/')
  expect(text).toMatch(/## Guidelines of the project\s+Write tests first\./)
  expect(text).toMatch(/## Guidelines of the person who started this run\s+Keep it short\./)
})

describe('what the rules are checked with', () => {
  const CHECKS = { files: [], fileCount: 0, scans: [], actions: [], commandsSeen: true }
  const handIn = async (checks: SessionOptions['checks'], error?: string) => {
    const { fake, session, step } = setUp([{ harness: 'claude-code' }], { checks })
    await session.submitPlan('claude-code', (await step('claude-code')).id, 'Plan')
    const { id } = await step('claude-code')
    await session.complete('claude-code', { assignmentId: id, ...(error ? { error } : { summary: 'Done' }) })
    return fake.submitted.map(({ input }) => input.checks)
  }

  it('goes with the result, not with a plan or an error', async () => {
    const read = vi.fn(async () => CHECKS)
    expect(await handIn(read)).toEqual([undefined, CHECKS])
    expect(read).toHaveBeenCalledExactlyOnceWith('claude-code')
    expect(await handIn(read, 'It broke')).toEqual([undefined, undefined])
  })

  it('is asked for once more when git was busy, and then left out, so that the platform stops the run', async () => {
    const busyOnce = vi.fn(async () => CHECKS as typeof CHECKS | null).mockRejectedValueOnce(new Error('busy'))
    expect(await handIn(busyOnce)).toEqual([undefined, CHECKS])
    const never = vi.fn(async () => null)
    expect(await handIn(never)).toEqual([undefined, undefined])
    expect(never).toHaveBeenCalledTimes(2)
  })
})

describe('the code after a step', () => {
  const HASH = 'a'.repeat(40)
  const DEBUG = { harness: 'claude-code', toolGroups: ['run', 'memory', 'debug'] }
  const handIn = async (steps: FakeStep[], treeHash: SessionOptions['treeHash'], error?: string) => {
    const { fake, session, step } = setUp(steps, { treeHash })
    await session.submitPlan('claude-code', (await step('claude-code')).id, 'Plan')
    const { id } = await step('claude-code')
    await session.complete('claude-code', { assignmentId: id, ...(error ? { error } : { summary: 'Done' }) })
    return fake.submitted.map(({ input }) => input.treeHash)
  }

  it('is told in a project with tests, so that a gate can compare it with them', async () => {
    expect(await handIn([DEBUG], async () => HASH)).toEqual([undefined, HASH])
  })

  it('is left out when it is not known, or when nobody needs it', async () => {
    expect(await handIn([DEBUG], async () => null)).toEqual([undefined, undefined])
    expect(await handIn([DEBUG], () => Promise.reject(new Error('git')))).toEqual([undefined, undefined])
    const read = vi.fn(async () => HASH)
    expect(await handIn([{ harness: 'claude-code' }], read)).toEqual([undefined, undefined])
    expect(await handIn([DEBUG], read, 'No access.')).toEqual([undefined, undefined])
    expect(read).not.toHaveBeenCalled()
  })
})

describe('a harness', () => {
  it('that does not connect gets the offer of step files, once', async () => {
    const { session, host } = setUp([{ harness: 'claude-code' }])
    await session.start()
    await vi.waitFor(() => expect(host.offerFiles).toHaveBeenCalledWith('claude-code'))
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(host.offerFiles).toHaveBeenCalledOnce()
    expect(host.offerContinue).not.toHaveBeenCalled()
  })

  it('that takes over and does not connect gets that offer too', async () => {
    const { session, host, step } = setUp([{ harness: 'claude-code' }, { harness: 'copilot' }])
    await session.start()
    await session.submitPlan('claude-code', (await step('claude-code')).id, 'Plan')
    await session.complete('claude-code', { assignmentId: (await step('claude-code')).id, summary: 'Done' })
    await session.next('claude-code', NEVER)
    await vi.waitFor(() => expect(host.offerFiles).toHaveBeenCalledWith('copilot'))
  })

  it('that ended its turn is offered again when its step is ready', async () => {
    const { fake, session, host, step } = setUp([{ harness: 'claude-code', needsApproval: true }], {
      times: { quietMs: 60_000 },
    })
    await session.start()
    await session.submitPlan('claude-code', (await step('claude-code')).id, 'Plan')
    session.harnessStopped('claude-code')
    await session.refresh()
    expect(host.offerContinue).not.toHaveBeenCalled()
    fake.approve()
    await session.refresh()
    await session.refresh()
    expect(host.offerContinue).toHaveBeenCalledExactlyOnceWith('claude-code')
  })

  it('that works on a step for long is left alone', async () => {
    const { session, host, step } = setUp([{ harness: 'claude-code' }])
    await session.start()
    await step('claude-code')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect([host.offerContinue, host.offerFiles].flatMap(({ mock }) => mock.calls)).toEqual([])
  })

  it('is told to end its turn after it waited many times', async () => {
    const { session, step } = setUp([{ harness: 'claude-code', needsApproval: true }], { times: { waitMs: 0 } })
    await session.submitPlan('claude-code', (await step('claude-code')).id, 'Plan')
    const waits = []
    for (let count = 0; count < 11; count++) waits.push(await session.next('claude-code', NEVER))
    expect(waits.map((turn) => turn.kind === 'wait' && turn.isLong)).toEqual([...Array(9).fill(false), true, false])
  })

  it('gets all of this through its tools', async () => {
    const { session, memory, fake } = setUp([{ harness: 'claude-code' }, { harness: 'copilot' }])
    const tools = session.toolsFor('claude-code')
    const text = await tools.nextStep(NEVER)
    for (const part of [
      'Plan this step',
      uuid(100),
      '.adlc/a.md',
      'tdd: .adlc/s.md',
      'Fix the login.',
      'adlc_submit_plan',
    ])
      expect(text).toContain(part)
    await tools.submitPlan(uuid(100), 'Plan')
    expect(await tools.nextStep(NEVER)).toMatch(/Approved plan\s+Plan[^]*adlc_complete_step/)
    await tools.completeStep({ assignmentId: uuid(101), summary: 'Done' })
    expect(await tools.nextStep(NEVER)).toContain('GitHub Copilot')
    expect(await tools.searchMemory('cache', 5)).toContain('Use it.')
    expect(await tools.searchMemory('none', 5)).toBe('Nothing was found.')
    await tools.addMemory({ title: 'T', content: 'C', kind: 'note' })
    expect(memory).toEqual([
      { title: 'T', content: 'C', kind: 'note', runId: fake.run.id, scope: 'story', storyId: fake.run.storyId },
    ])
  })
})

describe('the groups of tools of a harness', () => {
  it('follow its step, and it is told when they change', async () => {
    const onToolsChanged = vi.fn()
    const { session, step } = setUp([{ harness: 'claude-code', toolGroups: ['run'] }, { harness: 'claude-code' }], {
      onToolsChanged,
    })
    expect(session.toolGroupsFor('claude-code')).toEqual(['run', 'memory'])
    await session.submitPlan('claude-code', (await step('claude-code')).id, 'Plan')
    expect(session.toolGroupsFor('claude-code')).toEqual(['run'])
    const work = await session.next('claude-code', NEVER)
    // The same groups again are no news.
    expect(onToolsChanged).toHaveBeenCalledExactlyOnceWith('claude-code')
    expect(work.kind === 'step' && toolText(work)).not.toContain('adlc_search_memory')
    await session.complete('claude-code', { assignmentId: uuid(101), summary: 'Done' })
    await step('claude-code')
    expect(session.toolGroupsFor('claude-code')).toEqual(['run', 'memory'])
    expect(onToolsChanged).toHaveBeenCalledTimes(2)
    expect(session.toolGroupsFor('copilot')).toEqual(['run', 'memory'])
  })
})

it('explains problems so that a harness knows what to do', () => {
  expect(explainToHarness(new PlatformError('unreachable', 'Away.'))).toBe('Away. Wait a little and try again.')
  expect(explainToHarness(new PlatformError('refused', 'Old token.'))).toContain('ask the person to sign in')
  expect(explainToHarness(new PlatformError('unexpected', 'You may not.'))).toBe('You may not.')
  expect(explainToHarness(new Error('EACCES C:/secret'))).not.toContain('secret')
})
