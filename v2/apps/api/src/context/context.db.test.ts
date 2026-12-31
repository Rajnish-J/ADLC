import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CodeNeighboursSchema,
  CodeSearchResultSchema,
  ContextChoiceListSchema,
  ContextPackageWithTextsSchema,
  ContextQualitySchema,
  contextSettingsOf,
  ContextStatusSchema,
  type ApiError,
  type HarnessAssignment,
} from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { WORKFLOW_TEMPLATES } from '../db/catalog.js'
import {
  codeIndexJobs,
  contextChoices,
  contextPackages,
  projectRepositories,
  projects,
  runEvents,
  runs,
  stepAssignments,
  stories,
} from '../db/schema.js'
import { GitHubClient } from '../repos/github.js'
import { RepoSyncRunner } from '../repos/jobs.js'
import { createTestRepository } from '../repos/testRepository.js'
import { CodeIndexRunner } from './jobs.js'
import { SHOP } from './shop.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 })

// The index and the people are made once. A test changes only the settings, runs, choices and packages.
const CONTEXT = '/projects/SHOP/context'
const WINDOW = 'window-1234'
const SETTINGS = contextSettingsOf({})

let api: Awaited<ReturnType<typeof openTestApi>>
let remote: Awaited<ReturnType<typeof createTestRepository>>
let workDir: string
let server: Server
let index: CodeIndexRunner
let projectId: string
let story: string
let runId: string
/** What the orchestrator gives out next. */
let handedOut: HarnessAssignment
type Person = Awaited<ReturnType<typeof api.person>>
let owner: Person
let lead: Person
let developer: Person
let viewer: Person
let outsider: Person

beforeAll(async () => {
  remote = await createTestRepository()
  await remote.commit(SHOP)
  workDir = await mkdtemp(join(tmpdir(), 'adlc-work-'))
  server = createServer((request, response) => {
    request.resume()
    request.on('end', () => {
      const answer = JSON.stringify({ status: 'assignment', assignment: handedOut })
      response.writeHead(200, { 'content-type': 'application/json' }).end(answer)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const git = { github: new GitHubClient(), cipher: null, remoteUrl: () => remote.url, workDir }
  api = await openTestApi({
    orchestrator: { url, token: 'test-orchestrator-token' },
    codeIndex: (db) => (index = new CodeIndexRunner({ db, ...git, ai: null })),
  })
  projectId = (await api.addProject('SHOP')).id
  owner = await api.person('owner', projectId)
  lead = await api.person('lead', projectId)
  developer = await api.person('developer', projectId)
  viewer = await api.person('viewer', projectId)
  outsider = await api.person(null)
  const values = { projectId, number: 7, title: 'Retry failed payments' }
  story = (await api.db.insert(stories).values(values).returning())[0]!.id
  const [repository] = await api.db
    .insert(projectRepositories)
    .values({ projectId, owner: 'octocat', name: 'shop' })
    .returning()
  const syncs = new RepoSyncRunner({ db: api.db, ...git })
  await syncs.enqueue(repository!.id, 'startup')
  await syncs.idle()
  await index.follow(repository!.id)
  await index.idle()
})
afterAll(async () => {
  await index?.idle()
  await api?.close()
  server?.closeAllConnections()
  server?.close()
  await remote?.remove()
  if (workDir) await rm(workDir, { recursive: true, force: true })
})
beforeEach(async () => {
  await index.idle()
  await api.db.delete(contextPackages)
  await api.db.delete(contextChoices)
  await api.db.delete(runs)
  await api.db.update(projects).set({ settings: {} })
  api.events.length = 0
})

const code = (response: { json: () => unknown }) => (response.json() as ApiError).error

describe('reading the code of a project', () => {
  it('is for every member, and for nobody else', async () => {
    const reads = [
      '',
      '/search?q=charge',
      '/neighbours?path=src/jobs/queue.ts',
      '/settings',
      `/choices?storyId=${story}`,
    ]
    for (const path of reads) {
      expect((await viewer.call('GET', `${CONTEXT}${path}`)).statusCode, path).toBe(200)
      expect((await outsider.call('GET', `${CONTEXT}${path}`)).statusCode, path).toBe(404)
    }
    const task = { task: 'Retry failed payments' }
    expect((await viewer.call('POST', `${CONTEXT}/packages`, task)).statusCode).toBe(201)
    expect((await outsider.call('POST', `${CONTEXT}/packages`, task)).statusCode).toBe(404)
  })

  it('finds a symbol and what is around it', async () => {
    const found = CodeSearchResultSchema.parse((await viewer.call('GET', `${CONTEXT}/search?q=retryLater`)).json())
    expect(found).toMatchObject({ branch: 'main', search: 'words' })
    expect(found.hits[0]).toMatchObject({ symbol: 'PaymentService.retryLater', startLine: 11 })
    const response = await viewer.call('GET', `${CONTEXT}/neighbours?path=src/jobs/queue.ts&symbol=enqueue`)
    const around = CodeNeighboursSchema.parse(response.json())
    expect(around.symbols.map(({ name }) => name)).toContain('enqueue')
    expect(around.neighbours).toContainEqual(
      expect.objectContaining({ kind: 'calls', direction: 'in', symbol: 'PaymentService.retryLater' }),
    )
    expect((await viewer.call('GET', `${CONTEXT}/neighbours?path=src/none.ts`)).statusCode).toBe(404)
    expect((await viewer.call('GET', `${CONTEXT}/search?q=%20`)).statusCode).toBe(400)
  })

  it('says what is in the index', async () => {
    const status = ContextStatusSchema.parse((await viewer.call('GET', CONTEXT)).json())
    expect(status).toMatchObject({ linked: true, settings: SETTINGS, embeddings: { available: false, embedded: 0 } })
    expect(status.embeddings.pieces).toBeGreaterThan(0)
    expect(status.branches).toMatchObject([
      { name: 'main', isDefault: true, indexedSha: remote.git('rev-parse', 'HEAD') },
    ])
    expect(status.jobs[0]).toMatchObject({ status: 'succeeded', branch: 'main' })
    const other = await api.addProject('EMPTY')
    await api.join(other.id, viewer.id, 'viewer')
    expect((await viewer.call('GET', '/projects/EMPTY/context')).json()).toMatchObject({ linked: false, branches: [] })
    expect(code(await viewer.call('GET', '/projects/EMPTY/context/search?q=x'))).toBe('code_not_indexed')
    await api.db.delete(projects).where(eq(projects.id, other.id))
  })
})

describe('a package', () => {
  it('can be read again with its texts, but not from another project', async () => {
    const response = await viewer.call('POST', `${CONTEXT}/packages`, { task: 'Retry failed payments', storyId: story })
    const made = ContextPackageWithTextsSchema.parse(response.json())
    expect(made.package).toMatchObject({ story: 'SHOP-7', runId: null, purpose: 'implement' })
    const path = `/context/packages/${made.package.id}`
    const read = ContextPackageWithTextsSchema.parse((await developer.call('GET', `/projects/SHOP${path}`)).json())
    expect(read).toEqual(made)
    const other = await api.addProject('OTHER')
    await api.join(other.id, viewer.id, 'owner')
    expect((await viewer.call('GET', `/projects/OTHER${path}`)).statusCode).toBe(404)
    await api.db.delete(projects).where(eq(projects.id, other.id))
    for (const id of ['nope', randomUUID()]) {
      expect((await viewer.call('GET', `${CONTEXT}/packages/${id}`)).statusCode).toBe(404)
    }
  })

  it('that somebody tried is deleted after 30 days, and one of a run is kept', async () => {
    await addRun()
    await askForStep()
    const task = { task: 'Retry failed payments' }
    await viewer.call('POST', `${CONTEXT}/packages`, task)
    await api.db.update(contextPackages).set({ createdAt: new Date(Date.now() - 31 * 86_400_000) })
    await viewer.call('POST', `${CONTEXT}/packages`, task)
    const left = await api.db.select().from(contextPackages)
    expect(left).toHaveLength(2)
    expect(left.filter((one) => one.runId === runId)).toHaveLength(1)
  })
})

describe('what people choose for a story', () => {
  const choice = { path: 'src/mail/newsletter.ts', choice: 'pin' }
  const choose = (who: Person, body: object = choice) =>
    who.call('PUT', `${CONTEXT}/choices`, { storyId: story, ...body })

  it('counts in its packages, can be taken back, and is in the audit log once', async () => {
    const before = (await api.audit()).length
    const { choices } = ContextChoiceListSchema.parse((await choose(lead)).json())
    expect(choices).toEqual([{ ...choice, symbol: '' }])
    await choose(lead)
    expect((await api.audit()).slice(before).map(({ action }) => action)).toEqual(['story.context_changed'])
    const made = await viewer.call('POST', `${CONTEXT}/packages`, { task: 'Retry failed payments', storyId: story })
    expect(made.body).toContain('src/mail/newsletter.ts')
    expect((await choose(lead, { ...choice, choice: null })).json()).toEqual({ choices: [] })
  })

  it('is for those who may change the story', async () => {
    expect((await choose(viewer)).statusCode).toBe(403)
    expect((await choose(outsider)).statusCode).toBe(404)
    expect((await choose(lead, { ...choice, storyId: randomUUID() })).statusCode).toBe(404)
    expect((await choose(lead, { ...choice, path: '../out' })).statusCode).toBe(400)
  })
})

describe('the settings', () => {
  const change = (who: Person, more: object) => who.call('PUT', `${CONTEXT}/settings`, { ...SETTINGS, ...more })

  it('are changed by owners and leads, but only an owner lets code go to the provider', async () => {
    for (const who of [developer, viewer]) expect((await change(who, { budget: 4_000 })).statusCode).toBe(403)
    expect((await change(outsider, { budget: 4_000 })).statusCode).toBe(404)
    expect((await change(lead, { budget: 4_000 })).json()).toMatchObject({ budget: 4_000 })
    expect((await change(lead, { embeddings: true })).statusCode).toBe(403)
    expect((await change(owner, { embeddings: true })).statusCode).toBe(200)
    // Once it is on, a lead can change the rest.
    expect((await change(lead, { embeddings: true, budget: 6_000 })).statusCode).toBe(200)
    const last = (await api.audit()).at(-1)!
    expect(last).toMatchObject({ action: 'project.context_settings_changed', actorId: lead.id })
    expect(last.after).toMatchObject({ budget: 6_000 })
  })

  it('make the index again when it has other files, and not for another budget', async () => {
    const jobs = async () => (await api.db.select().from(codeIndexJobs)).filter(({ trigger }) => trigger === 'settings')
    const before = (await jobs()).length
    await change(lead, { budget: 4_000 })
    expect(await jobs()).toHaveLength(before)
    await change(lead, { budget: 4_000, exclude: ['docs'] })
    await index.idle()
    expect((await jobs()).length).toBeGreaterThan(before)
    await change(lead, {})
    await index.idle()
  })

  it('can build the index again', async () => {
    expect((await developer.call('POST', `${CONTEXT}/rebuild`)).statusCode).toBe(403)
    const response = await lead.call('POST', `${CONTEXT}/rebuild`)
    expect(response.statusCode).toBe(202)
    expect(ContextStatusSchema.parse(response.json()).jobs[0]).toMatchObject({ trigger: 'rebuild' })
    await index.idle()
  })
})

const assignment = (more: Partial<HarnessAssignment> = {}): HarnessAssignment => ({
  id: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33',
  stepId: 'work-1',
  nodeId: 'work',
  phase: 'execute',
  harness: 'claude-code',
  agentSlug: 'implementer',
  skills: [],
  task: 'Put failed payments back in the queue.',
  approvedPlan: 'Change `retryLater`.',
  context: { purpose: 'implement', budget: null },
  ...more,
})

async function addRun(given = assignment(), status: 'delivered' | 'submitted' = 'delivered') {
  const [run] = await api.db
    .insert(runs)
    .values({
      projectId,
      storyId: story,
      workflowName: 'Delivery',
      specSnapshot: WORKFLOW_TEMPLATES[0]!,
      driver: 'orchestrator',
      origin: 'web',
      status: 'running',
      userId: developer.id,
      clientId: WINDOW,
    })
    .returning()
  runId = run!.id
  handedOut = given
  const { id, stepId, nodeId, phase, harness, ...payload } = given
  await api.db.insert(stepAssignments).values({ id, runId, stepId, nodeId, phase, harness, payload, status })
}
const askForStep = (who: Person = developer, more: object = {}) =>
  who.call('POST', `/projects/SHOP/runs/${runId}/context`, { clientId: WINDOW, assignmentId: handedOut.id, ...more })
const next = async () => {
  const body = { clientId: WINDOW, harness: 'claude-code' }
  return (await developer.call('POST', `/projects/SHOP/runs/${runId}/next`, body)).json() as {
    assignment: HarnessAssignment
  }
}

describe('the context of a step', () => {
  it('is made for the window that has the run', async () => {
    await addRun()
    const response = await askForStep()
    expect(response.statusCode).toBe(201)
    const { package: made } = ContextPackageWithTextsSchema.parse(response.json())
    expect(made).toMatchObject({ runId, stepId: 'work-1', story: 'SHOP-7', budget: SETTINGS.budget })
    expect(made.task).toBe('Retry failed payments\n\nPut failed payments back in the queue.\n\nChange `retryLater`.')
    // The step was asked for again, after a lost answer.
    expect(ContextPackageWithTextsSchema.parse((await askForStep()).json()).package.id).toBe(made.id)
    expect(await api.db.select().from(contextPackages)).toHaveLength(1)
  })

  it('is refused for another person, another window and another step', async () => {
    await addRun()
    for (const who of [lead, viewer]) expect((await askForStep(who)).statusCode).toBe(403)
    expect((await askForStep(outsider)).statusCode).toBe(404)
    expect(code(await askForStep(developer, { clientId: 'window-5678' }))).toBe('other_window')
    expect((await askForStep(developer, { assignmentId: randomUUID() })).statusCode).toBe(404)
  })

  it('is refused for a step that is over, and for one without context', async () => {
    await addRun(assignment(), 'submitted')
    expect(code(await askForStep())).toBe('step_ended')
    const { context, ...without } = assignment({ id: randomUUID() })
    expect(context).toBeDefined()
    await addRun(without)
    expect(code(await askForStep())).toBe('context_off')
  })

  it('has the size that the workflow gives the step', async () => {
    await addRun(assignment({ context: { purpose: 'review', budget: 2_000 } }))
    const response = await askForStep(developer, { changed: ['src/mail/newsletter.ts'] })
    const { package: made } = ContextPackageWithTextsSchema.parse(response.json())
    expect(made).toMatchObject({ purpose: 'review', budget: 2_000 })
    expect(JSON.stringify(made.pieces)).toContain('src/mail/newsletter.ts')
  })

  it('can be held against what the step opened and changed', async () => {
    await addRun()
    const { package: made } = ContextPackageWithTextsSchema.parse((await askForStep()).json())
    const read = async () =>
      ContextPackageWithTextsSchema.parse((await viewer.call('GET', `${CONTEXT}/packages/${made.id}`)).json())
    // Until the window says that the step got it.
    expect(await read()).not.toHaveProperty('uses')
    const about = { runId, stepId: 'work-1', at: new Date() }
    await api.db.insert(runEvents).values([
      { ...about, seq: 1, type: 'context.given', data: { purpose: 'implement', packageId: made.id } },
      { ...about, seq: 2, type: 'tool.called', tool: 'Read', path: 'src/jobs/queue.ts' },
      { ...about, seq: 3, type: 'file.changed', path: 'src/payments/service.ts', data: { change: 'modified' } },
    ])
    const { uses } = await read()
    const useOf = (path: string) =>
      uses![made.pieces.findIndex((piece) => piece.type === 'code' && piece.path === path)]
    expect(useOf('src/payments/service.ts')).toBe('changed')
    expect(useOf('src/jobs/queue.ts')).toBe('opened')
    const response = await viewer.call('GET', `${CONTEXT}/quality`)
    const { weeks } = ContextQualitySchema.parse(response.json())
    expect(weeks).toMatchObject([
      { steps: 1, without: 0, changed: { files: 1, found: 1 }, given: { steps: 1, used: 2 }, notKnown: 0 },
    ])
    expect((await outsider.call('GET', `${CONTEXT}/quality`)).statusCode).toBe(404)
  })

  it('comes with the tools for it, unless the project switched it off', async () => {
    await addRun()
    expect((await next()).assignment).toMatchObject({
      context: { purpose: 'implement', budget: null },
      toolGroups: ['run', 'memory', 'context'],
    })
    await api.db.update(projects).set({ settings: { context: { enabled: false } } })
    const off = (await next()).assignment
    expect(off).not.toHaveProperty('context')
    expect(off).not.toHaveProperty('toolGroups')
    expect(code(await askForStep())).toBe('context_off')
  })
})
