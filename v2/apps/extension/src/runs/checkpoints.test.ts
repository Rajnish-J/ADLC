import type { MemorySearch } from '@adlc/contracts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PlatformError } from '../platform/client.js'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { FakeRun, uuid, type FakeStep } from '../testing/runs.js'
import { parseResult, StepFiles } from './checkpoints.js'
import { WorkFolder } from './folder.js'
import { RunSession, type SessionClient } from './session.js'
import type { DebugActions } from '../mcp/tools.js'

const WINDOW = 'window-0001'
const RUN = `.adlc/runs/${uuid(1)}`
const NEXT = `${RUN}/next-cline.md`

type Case = { fails?: boolean; toolGroups?: string[] }

let folder: TempFolder
const open: { dispose(): void }[] = []
beforeEach(async () => {
  folder = await tempFolder()
})
afterEach(async () => {
  open.splice(0).forEach((one) => one.dispose())
  // A write that was going on may still end.
  await new Promise((resolve) => setTimeout(resolve, 30))
  await folder.remove()
})

function setUp(steps: FakeStep[], lateMs = 60_000) {
  const fake = new FakeRun(steps)
  fake.claim(WINDOW)
  const problem = { submit: null as Error | null, memory: null as Error | null }
  const found: { item: { title: string; kind: string; scope: string; content: string } }[] = []
  const searched: string[] = []
  const failed = { diagnosis: null as string | null }
  const client: Partial<SessionClient> = {
    run: async () => fake.detail(),
    nextAssignment: async (_key, _run, { clientId, harness }) => fake.next(clientId, harness),
    submitAssignment: async (_key, _run, id, input) => {
      if (problem.submit) throw problem.submit
      fake.submit(id, input)
    },
    searchMemory: async (_key, query) => {
      searched.push(query)
      if (problem.memory) throw problem.memory
      return { results: found } as unknown as MemorySearch
    },
    runHistory: async () => ({ text: '# Tried before' }),
  }
  const nothing = () => {}
  const session = new RunSession({
    run: fake.run,
    projectKey: 'DEMO',
    clientId: WINDOW,
    firstHarness: 'cline',
    call: (work) => work(client as SessionClient),
    materials: { prepare: async () => ({ agentFile: null, skills: [{ slug: 'tdd', file: null }] }) },
    host: {
      open: async () => {},
      offerReview: nothing,
      offerContinue: nothing,
      offerFiles: nothing,
      ended: nothing,
      closed: nothing,
    },
    debug: { latestDiagnosis: async () => failed.diagnosis } as DebugActions,
    times: { waitMs: 10, pollMs: 5 },
  })
  const onLate = vi.fn()
  const files = new StepFiles(session, 'cline', new WorkFolder(folder.root), onLate, 10, lateMs)
  open.push(session, files)
  // Windows can hold up the replacing of a file for longer than the second that is the default.
  const nextSays = (text: string) =>
    vi.waitFor(async () => expect(await folder.read(NEXT)).toContain(text), { timeout: 5_000 })
  return { fake, files, onLate, problem, nextSays, found, searched, failed }
}

it('gives the steps in a file and takes the results from files', async () => {
  const { fake, files, nextSays } = setUp([{ harness: 'cline', needsApproval: true }, { harness: 'copilot' }])
  const work = files.run()
  await nextSays(`Write your whole plan to ${RUN}/${uuid(100)}/plan.md`)
  // Git does not see any of it.
  expect(await folder.read('.adlc/.gitignore')).toBe('*\n')
  await folder.write(`${RUN}/${uuid(100)}/plan.md`, '# Plan\n\n1. Look\n')
  await nextSays('a person has to approve')
  fake.approve()
  await nextSays(`Write a summary to ${RUN}/${uuid(101)}/done.md`)
  await folder.write(`${RUN}/${uuid(101)}/done.md`, 'Fixed it.\n\nSkills used: tdd\nChanged files: a.ts, `b.ts`\n')
  await nextSays('GitHub Copilot, which takes over')
  await work
  expect(fake.submitted.map(({ input }) => input)).toEqual([
    { clientId: WINDOW, plan: '# Plan\n\n1. Look' },
    {
      clientId: WINDOW,
      output: 'Fixed it.',
      skillsUsed: [{ slug: 'tdd', evidence: 'declared' }],
      changedFiles: ['a.ts', 'b.ts'],
    },
  ])
})

it('puts what the team knows next to the step', async () => {
  const { files, nextSays, found, searched } = setUp([{ harness: 'cline' }])
  found.push({ item: { title: 'Cache', kind: 'decision', scope: 'project', content: 'Use it.' } })
  void files.run()
  const path = `${RUN}/${uuid(100)}/memory.md`
  await nextSays(path)
  expect(await folder.read(path)).toBe('## Cache\n\ndecision, project memory\n\nUse it.\n')
  expect(searched).toEqual(['Fix the login.'])
})

it('puts what was tried before next to the step, when there is something', async () => {
  const { files, nextSays } = setUp([{ harness: 'cline', toolGroups: ['run', 'recordings'] }])
  void files.run()
  const path = `${RUN}/${uuid(100)}/history.md`
  await nextSays(path)
  expect(await folder.read(path)).toBe('# Tried before\n')
})

it('puts the cause of failed tests next to the step, when the step needs it', async () => {
  const { files, nextSays, failed } = setUp([{ harness: 'cline', toolGroups: ['run', 'debug'] }])
  failed.diagnosis = '# Why it failed'
  void files.run()
  const path = `${RUN}/${uuid(100)}/diagnosis.md`
  await nextSays(path)
  expect(await folder.read(path)).toBe('# Why it failed\n')
  const other = setUp([{ harness: 'cline' }])
  other.failed.diagnosis = '# Why it failed'
  void other.files.run()
  await vi.waitFor(async () => expect(await folder.read(NEXT)).not.toContain('diagnosis.md'))
})

it.each([
  ['nothing is known', {}, 1],
  ['the platform does not answer', { fails: true }, 1],
  ['the step does not need memory', { toolGroups: ['run'] }, 0],
])('gives the step without it when %s', async (_case, { fails, toolGroups }: Case, searches) => {
  const { files, nextSays, problem, searched } = setUp([{ harness: 'cline', ...(toolGroups ? { toolGroups } : {}) }])
  if (fails) problem.memory = new PlatformError('unreachable', 'Away.')
  void files.run()
  await nextSays('Write your whole plan')
  expect(await folder.read(NEXT)).not.toContain('Prepared for you')
  expect(searched).toHaveLength(searches)
})

it('hands in a failure, and says that the run is over', async () => {
  const { fake, files, nextSays } = setUp([{ harness: 'cline' }])
  const work = files.run()
  await nextSays('plan.md')
  await folder.write(`${RUN}/${uuid(100)}/plan.md`, 'Failed: there is no login.')
  await nextSays('The run failed.')
  await work
  expect(fake.submitted[0]!.input).toMatchObject({ error: 'there is no login.' })
})

it('waits until the harness wrote all of its result', async () => {
  const { fake, files, nextSays } = setUp([{ harness: 'cline' }])
  void files.run()
  await nextSays('plan.md')
  let text = ''
  for (let part = 0; part < 12; part++) {
    text += `part ${part}\n`
    await folder.write(`${RUN}/${uuid(100)}/plan.md`, text)
    await new Promise((resolve) => setTimeout(resolve, 3))
  }
  await vi.waitFor(() => expect(fake.submitted).toHaveLength(1))
  expect(fake.submitted[0]!.input.plan).toBe(text.trim())
})

it('keeps a result until the platform can take it', async () => {
  const { fake, files, nextSays, problem } = setUp([{ harness: 'cline' }])
  problem.submit = new PlatformError('unreachable', 'Away.')
  void files.run()
  await nextSays('plan.md')
  await folder.write(`${RUN}/${uuid(100)}/plan.md`, 'Plan')
  await new Promise((resolve) => setTimeout(resolve, 60))
  expect(fake.submitted).toEqual([])
  problem.submit = null
  await vi.waitFor(() => expect(fake.submitted).toHaveLength(1))
})

it('tells when a step comes after a long wait, because the harness no longer reads then', async () => {
  const { fake, files, nextSays, onLate } = setUp([{ harness: 'cline', needsApproval: true }], 20)
  void files.run()
  await nextSays('plan.md')
  expect(onLate).not.toHaveBeenCalled()
  await folder.write(`${RUN}/${uuid(100)}/plan.md`, 'Plan')
  await nextSays('a person has to approve')
  await new Promise((resolve) => setTimeout(resolve, 40))
  fake.approve()
  await vi.waitFor(() => expect(onLate).toHaveBeenCalledOnce())
})

it.each([
  ['Done.', { summary: 'Done.' }],
  ['\uFEFFDone.\r\n\r\nChanged files: a.ts\r\n', { summary: 'Done.', changedFiles: ['a.ts'] }],
  ['Skills used: tdd is good\n\nMore text', { summary: 'Skills used: tdd is good\n\nMore text' }],
  ['Done.\nskills used: none', { summary: 'Done.', skillsUsed: [] }],
  ['Skills used: tdd', { summary: 'The harness gave no summary.', skillsUsed: ['tdd'] }],
  ['failed: No access\nto it', { error: 'No access\nto it' }],
  ['It failed: but I fixed it', { summary: 'It failed: but I fixed it' }],
])('reads the result %j', (text, result) => {
  expect(parseResult(text)).toEqual(result)
})
