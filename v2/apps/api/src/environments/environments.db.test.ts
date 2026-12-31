import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  ApiErrorSchema,
  EnvironmentCheckSchema,
  MyComputersSchema,
  ProjectEnvironmentSchema,
  RunDetailSchema,
  RunEnvironmentSchema,
  type CheckItem,
  type ThisComputer,
} from '@adlc/contracts'
import { ENVIRONMENT_FILE } from '@adlc/core/environment'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { WORKFLOW_TEMPLATES } from '../db/catalog.js'
import {
  computers,
  environmentChecks,
  projectRepositories,
  projects,
  repoBlobs,
  repoBranches,
  repoFiles,
  runEnvironments,
  runs,
  runSteps,
} from '../db/schema.js'

const TOKEN = 'test-orchestrator-token'
const WINDOW = 'window-1234'
const BASE = '/projects/DEMO/environment'
/** Built from parts, so that no secret scanner takes it for a real one. */
const SECRET = ['ghp', 'Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56Qr78'].join('_')

let api: Awaited<ReturnType<typeof openTestApi>>
let server: Server
let calls: { path: string; body: Record<string, unknown> }[]
let status: number
let projectId: string
type Person = Awaited<ReturnType<typeof api.person>>
let owner: Person
let lead: Person
let developer: Person
let other: Person
let outsider: Person

const computer = (name = 'laptop'): ThisComputer => ({ key: randomUUID(), name, platform: 'linux' })
const missing: CheckItem = {
  kind: 'variable',
  name: 'SHOP_KEY',
  status: 'missing',
  detail: 'Not set',
  fix: 'Add it to .env.',
}
const fine: CheckItem = { kind: 'tool', name: 'node', status: 'ok', detail: '24.1.0', fix: null }
const environment = (at: ThisComputer, more: object = {}) => ({
  computer: at,
  runId: null,
  folderName: 'shop',
  isOwn: false,
  status: 'running',
  services: [{ name: 'api', status: 'running', port: 3000 }],
  sharesDatabase: false,
  startedAt: '2026-12-22T09:00:00.000Z',
  ...more,
})

beforeAll(async () => {
  server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += String(chunk)
    calls.push({ path: request.url!, body: JSON.parse(text || '{}') as Record<string, unknown> })
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(status === 204 ? undefined : JSON.stringify({ error: 'run_ended', message: 'It is over.' }))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  api = await openTestApi({ orchestrator: { url, token: TOKEN } })
  const project = await api.addProject('DEMO')
  projectId = project.id
  owner = await api.person('owner', projectId)
  lead = await api.person('lead', projectId)
  developer = await api.person('developer', projectId)
  other = await api.person('developer', projectId)
  outsider = await api.person(null)
})
afterAll(async () => {
  await api.close()
  server.closeAllConnections()
  await new Promise((done) => server.close(done))
})
beforeEach(async () => {
  calls = []
  status = 204
  api.events.length = 0
  await api.db.delete(computers)
  await api.db.delete(runs)
  await api.db.delete(projectRepositories)
  await api.db.update(projects).set({ settings: {} }).where(eq(projects.id, projectId))
})

async function addRun(more: Partial<typeof runs.$inferInsert> = {}) {
  const [run] = await api.db
    .insert(runs)
    .values({
      projectId,
      userId: developer.id,
      workflowName: 'Delivery',
      specSnapshot: WORKFLOW_TEMPLATES[0]!,
      driver: 'orchestrator',
      origin: 'web',
      status: 'running',
      clientId: WINDOW,
      environmentCheck: true,
      ...more,
    })
    .returning()
  return run!.id
}
const codeOf = (response: { json: () => unknown }) => ApiErrorSchema.parse(response.json()).error
const check = (person: Person, items: CheckItem[], at = computer(), runId?: string) =>
  person.call('POST', `${BASE}/checks`, {
    computer: at,
    folderName: 'shop',
    items,
    ...(runId ? { run: { id: runId, clientId: WINDOW } } : {}),
  })
const mine = async (person: Person) => MyComputersSchema.parse((await person.call('GET', `${BASE}/computers`)).json())

describe('computers', () => {
  it('are shown only to their person, whatever the role of the other one', async () => {
    const at = computer()
    expect((await check(developer, [missing], at)).statusCode).toBe(201)
    const id = randomUUID()
    expect((await developer.call('PUT', `${BASE}/running/${id}`, environment(at))).statusCode).toBe(200)

    const found = await mine(developer)
    expect(found.computers).toEqual([expect.objectContaining({ name: 'laptop', platform: 'linux', isOnline: true })])
    expect(found.computers[0]!.lastCheck).toMatchObject({ passed: false, items: [missing], folderName: 'shop' })
    expect(found.environments).toEqual([expect.objectContaining({ id, status: 'running', stoppedAt: null })])
    for (const person of [owner, lead, other]) expect(await mine(person)).toEqual({ computers: [], environments: [] })
    expect((await outsider.call('GET', `${BASE}/computers`)).statusCode).toBe(404)
  })

  it('are not taken over by somebody who knows their key or the id of an environment', async () => {
    const at = computer()
    const id = randomUUID()
    await developer.call('PUT', `${BASE}/running/${id}`, environment(at))
    const stolen = await other.call('PUT', `${BASE}/running/${id}`, environment(at, { status: 'failed' }))
    expect(stolen.statusCode).toBe(404)
    await other.call('PUT', '/me/computers/running', { computer: at, ids: [] })
    expect((await mine(developer)).environments[0]!.status).toBe('running')
    expect((await mine(other)).environments).toEqual([])
  })

  it('are offline when nothing was heard from them, and keep their last check', async () => {
    await check(developer, [fine])
    await api.db.update(computers).set({ lastSeenAt: new Date(Date.now() - 100_000) })
    const [found] = (await mine(developer)).computers
    expect(found).toMatchObject({ isOnline: false, lastCheck: { passed: true } })
  })

  it('are there while a window is open, and nothing about them goes to the orchestrator', async () => {
    const at = computer('desk')
    const input = { harnesses: ['claude-code'], features: ['checks', 'git', 'environment'], computer: at }
    expect((await developer.call('PUT', `/harness-windows/${WINDOW}`, input)).statusCode).toBe(204)
    expect((await developer.call('PUT', `/harness-windows/${WINDOW}`, input)).statusCode).toBe(204)
    expect((await mine(developer)).computers).toEqual([expect.objectContaining({ name: 'desk', isOnline: true })])
    expect(calls.map(({ body }) => body)).toEqual(
      Array(2).fill({ harnesses: input.harnesses, features: input.features }),
    )
  })

  it('tell only their person that something changed', async () => {
    await check(developer, [fine])
    expect(api.events).toEqual([
      expect.objectContaining({
        userId: developer.id,
        event: { type: 'environment.changed', projectKey: 'DEMO', action: 'checked', actorId: developer.id },
      }),
    ])
  })
})

describe('checks', () => {
  it('take the place of the one before, when no run asked for them', async () => {
    const at = computer()
    await check(developer, [missing], at)
    await check(developer, [fine], at)
    expect(await api.db.select().from(environmentChecks)).toHaveLength(1)
    expect((await mine(developer)).computers[0]!.lastCheck!.passed).toBe(true)
  })

  it('never keep or give back a secret, wherever it was put', async () => {
    const item = { ...missing, name: SECRET, detail: `Found ${SECRET}`, fix: `Remove ${SECRET}` }
    const answers = [await check(developer, [item]), await developer.call('GET', `${BASE}/computers`)]
    const stored = await api.db.select().from(environmentChecks)
    expect(stored).toHaveLength(1)
    expect(JSON.stringify([answers.map((one) => one.body), stored, calls, api.events])).not.toContain(SECRET)
  })

  it('have no place for the value of a variable or the path of a folder', async () => {
    const send = (more: object) =>
      developer.call('POST', `${BASE}/checks`, { computer: computer(), folderName: 'shop', items: [missing], ...more })
    expect((await send({ items: [{ ...missing, value: 'blue-horse' }] })).statusCode).toBe(400)
    expect((await send({ folderName: '/home/ada/shop' })).statusCode).toBe(400)
    expect((await send({ env: { SHOP_KEY: 'blue-horse' } })).statusCode).toBe(400)
  })
})

describe('a run that waits for its environment', () => {
  const wait = async (person: Person, runId: string) =>
    RunDetailSchema.parse((await person.call('GET', `/projects/DEMO/runs/${runId}`)).json()).environmentWait

  it('says so to everyone, and what is missing only to its person', async () => {
    const runId = await addRun()
    expect(await wait(developer, runId)).toEqual({ check: null })
    const sent = EnvironmentCheckSchema.parse((await check(developer, [missing], computer(), runId)).json())
    expect(calls).toEqual([{ path: `/runs/${runId}/environment-check`, body: { clientId: WINDOW, checkId: sent.id } }])
    expect((await wait(developer, runId))!.check).toMatchObject({ id: sent.id, passed: false })
    expect(await wait(lead, runId)).toEqual({ check: null })

    await check(developer, [fine], computer(), runId)
    expect(await wait(developer, runId)).toBeNull()
  })

  it('waits also with the steps of an earlier run, and not with one of its own', async () => {
    const runId = await addRun()
    const step = { runId, nodeId: 'a', label: 'A', kind: 'agent' as const, status: 'succeeded' as const }
    await api.db.insert(runSteps).values({ ...step, stepId: 'a-1', seq: 1, takenFromRunId: randomUUID() })
    expect(await wait(developer, runId)).not.toBeNull()
    await api.db.insert(runSteps).values({ ...step, stepId: 'b-1', seq: 2 })
    expect(await wait(developer, runId)).toBeNull()
  })

  it('is not there without the setting, or when the run is over', async () => {
    expect(await wait(developer, await addRun({ environmentCheck: false }))).toBeNull()
    expect(await wait(developer, await addRun({ status: 'cancelled' }))).toBeNull()
  })

  it('takes a check only from its person and its window', async () => {
    const runId = await addRun()
    expect((await check(other, [fine], computer(), runId)).statusCode).toBe(403)
    const elsewhere = await developer.call('POST', `${BASE}/checks`, {
      computer: computer(),
      folderName: 'shop',
      items: [fine],
      run: { id: runId, clientId: 'window-9999' },
    })
    expect(codeOf(elsewhere)).toBe('other_window')
    expect(await api.db.select().from(environmentChecks)).toEqual([])
    status = 409
    expect(codeOf(await check(developer, [fine], computer(), runId))).toBe('run_ended')
  })
})

describe('what runs on a computer', () => {
  it('changes with each report, and one that is sent again changes nothing', async () => {
    const at = computer()
    const id = randomUUID()
    const send = async (more: object) =>
      RunEnvironmentSchema.parse((await developer.call('PUT', `${BASE}/running/${id}`, environment(at, more))).json())
    expect(await send({ status: 'starting' })).toMatchObject({ status: 'starting', stoppedAt: null })
    await send({})
    const { stoppedAt } = await send({ status: 'stopped' })
    expect(stoppedAt).not.toBeNull()
    expect((await send({ status: 'stopped' })).stoppedAt).toBe(stoppedAt)
    expect(await api.db.select().from(runEnvironments)).toHaveLength(1)
  })

  it('is stopped when the computer does not know it any more', async () => {
    const at = computer()
    const [kept, gone] = [randomUUID(), randomUUID()]
    for (const id of [kept, gone]) await developer.call('PUT', `${BASE}/running/${id}`, environment(at))
    const elsewhere = randomUUID()
    await developer.call('PUT', `${BASE}/running/${elsewhere}`, environment(computer('desk')))
    const response = await developer.call('PUT', '/me/computers/running', { computer: at, ids: [kept] })
    expect(response.statusCode).toBe(204)
    const statuses = new Map((await mine(developer)).environments.map(({ id, status }) => [id, status]))
    expect([kept, gone, elsewhere].map((id) => statuses.get(id))).toEqual(['running', 'stopped', 'running'])
  })
})

describe('the description', () => {
  const read = async () => ProjectEnvironmentSchema.parse((await developer.call('GET', `${BASE}/description`)).json())
  async function addRepository(files: Record<string, string>, indexedSha: string | null = 'a'.repeat(40)) {
    const [repository] = await api.db
      .insert(projectRepositories)
      .values({ projectId, owner: 'acme', name: 'shop', defaultBranch: 'main' })
      .returning()
    const repositoryId = repository!.id
    const [branch] = await api.db
      .insert(repoBranches)
      .values({ repositoryId, name: 'main', remoteSha: 'a'.repeat(40), indexedSha })
      .returning()
    for (const [at, [path, content]] of Object.entries(files).entries()) {
      const sha = String(at).padStart(40, '0')
      await api.db.insert(repoBlobs).values({ repositoryId, sha, content, size: content.length })
      const [name, dir] = [path.split('/').at(-1)!, path.split('/').slice(0, -1).join('/')]
      const file = { branchId: branch!.id, path, name, dir, type: 'file' as const, mode: '100644' }
      await api.db.insert(repoFiles).values({ ...file, blobSha: sha, status: 'stored' })
    }
  }

  it('says why there is none', async () => {
    expect((await read()).status).toBe('no_repository')
    await addRepository({}, null)
    expect(await read()).toMatchObject({ status: 'not_loaded', branch: 'main' })
  })

  it('comes from the default branch, with a link to the file', async () => {
    await addRepository({ [ENVIRONMENT_FILE]: 'version: 1\nvariables:\n  SHOP_KEY: {}\n' })
    expect(await read()).toMatchObject({
      status: 'found',
      url: 'https://github.com/acme/shop/blob/main/.adlc/environment.yaml',
      description: { variables: [{ name: 'SHOP_KEY' }] },
    })
  })

  it('names the lines that are wrong', async () => {
    await addRepository({ [ENVIRONMENT_FILE]: 'version: 1\nservice: {}\n' })
    const found = await read()
    expect(found).toMatchObject({ status: 'invalid', description: null })
    expect(found.problems[0]!.line).toBe(2)
  })

  it('is proposed when the project has none', async () => {
    await addRepository({
      'package.json': JSON.stringify({ engines: { node: '>=22' } }),
      'package-lock.json': '{}',
      '.env.example': `SHOP_KEY=${SECRET}\n`,
    })
    const found = await read()
    expect(found).toMatchObject({ status: 'missing', url: null })
    expect(found.proposal).toMatch(/node[^]*npm[^]*SHOP_KEY/)
    expect(found.proposal).not.toContain(SECRET)
  })
})

describe('the settings', () => {
  const SETTINGS = `${BASE}/settings`
  const wanted = { checkBeforeRun: true, drivers: ['process', 'container'] }

  it('are changed by owners and leads, and written down', async () => {
    expect((await developer.call('GET', SETTINGS)).json()).toEqual({ checkBeforeRun: false, drivers: ['process'] })
    expect((await developer.call('PUT', SETTINGS, wanted)).statusCode).toBe(403)
    expect((await lead.call('PUT', SETTINGS, wanted)).json()).toEqual(wanted)
    expect((await developer.call('GET', SETTINGS)).json()).toEqual(wanted)
    expect((await api.audit()).at(-1)).toMatchObject({ action: 'project.environment_settings_changed' })
    expect((await owner.call('PUT', SETTINGS, { drivers: [] })).statusCode).toBe(400)
  })

  it('leave the other settings of the project alone', async () => {
    await api.db
      .update(projects)
      .set({ settings: { evidence: { evidenceDays: 5 } } })
      .where(eq(projects.id, projectId))
    await lead.call('PUT', SETTINGS, wanted)
    const [project] = await api.db.select().from(projects).where(eq(projects.id, projectId))
    expect(project!.settings).toEqual({ evidence: { evidenceDays: 5 }, environment: wanted })
  })
})
