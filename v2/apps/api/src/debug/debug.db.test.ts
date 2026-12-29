import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  API_BASE_PATH,
  ApiErrorSchema,
  DebugSessionDetailSchema,
  DebugSessionListSchema,
  EvidenceDetailSchema,
  FlakyTestListSchema,
  SimilarFailuresSchema,
  TestReportReceiptSchema,
  testSettingsOf,
  type EvidenceRef,
} from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { buildApp } from '../app.js'
import { createAccessToken } from '../auth/tokens.js'
import { WORKFLOW_TEMPLATES } from '../db/catalog.js'
import {
  debugSessions,
  diagnoses,
  memoryItems,
  projects,
  runArtifacts,
  runEvents,
  runs,
  stories,
  testResults,
  testRuns,
} from '../db/schema.js'
import { EventBus, type BusItem } from '../events/bus.js'

const TOKEN = 'test-orchestrator-token'
const SESSIONS = '/projects/DEMO/debug/sessions'
const SETTINGS = '/projects/DEMO/test-settings'
const REPORT_ID = '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33'
const AT = new Date('2026-12-22T09:00:00.000Z')
const COMMANDS = { commands: [{ name: 'Unit tests', runner: 'vitest', command: 'npm test -- --key=blue-horse' }] }

let api: Awaited<ReturnType<typeof openTestApi>>
let app: ReturnType<typeof buildApp>
let server: Server
let bus: EventBus
let events: BusItem['event'][]
let calls: { path: string; body: Record<string, unknown> }[]
let projectId: string
let runId: string
type Person = Awaited<ReturnType<typeof person>>
let owner: Person
let lead: Person
let developer: Person
let other: Person
let viewer: Person
let outsider: Person

/** Stands in for the orchestrator: it writes the tables the way it does. */
async function orchestrate(path: string, body: Record<string, unknown>): Promise<object> {
  const [, area, id, action] = path.split('/')
  if (area === 'runs') {
    if (action === 'test-runs') {
      await api.db.insert(testRuns).values({ ...facts, id: body.id as string, runId: id! })
      return { sessionId: await addSession({ testRunId: body.id as string }) }
    }
    return { id: await addSession({ trigger: body.trigger as 'person' }) }
  }
  if (action === 'close') {
    const status = body.status as 'resolved'
    await api.db.update(debugSessions).set({ status }).where(eq(debugSessions.id, id!))
  }
  return {}
}

const facts = {
  runner: 'vitest' as const,
  name: 'Unit tests',
  command: 'npm test',
  passed: 1,
  failed: 1,
  skipped: 0,
  broken: 0,
  exitCode: 1,
  startedAt: AT,
  finishedAt: AT,
}

async function addSession(values: Partial<typeof debugSessions.$inferInsert> = {}) {
  const [session] = await api.db
    .insert(debugSessions)
    .values({ runId, trigger: 'tests_failed', status: 'diagnosed', ...values })
    .returning()
  return session!.id
}

/** A session with everything: a failed test, a diagnosis, and a log as its evidence. */
async function addDiagnosed() {
  await api.db.insert(testRuns).values({ ...facts, id: REPORT_ID, runId })
  const result = { testRunId: REPORT_ID, file: 'a.test.ts', durationMs: 5, retries: 0 }
  await api.db.insert(testResults).values([
    { ...result, seq: 0, name: 'fine', status: 'passed' },
    { ...result, seq: 1, name: 'pays', status: 'failed', error: 'secret words', signature: '0123456789abcdef' },
  ])
  const sessionId = await addSession({ testRunId: REPORT_ID })
  const artifactId = randomUUID()
  const content = { status: 'kept', artifactId, kind: 'log', truncated: false }
  await api.db.insert(runEvents).values({ runId, seq: 1, type: 'log.captured', at: AT, data: { content } })
  await api.db.insert(runArtifacts).values({
    id: artifactId,
    runId,
    seq: 1,
    kind: 'log',
    content: 'pool is empty',
    size: 13,
    hash: '',
    truncated: false,
    expiresAt: new Date(Date.now() + 86_400_000),
  })
  const timeline: EvidenceRef[] = [
    { number: 1, source: 'log', at: AT.toISOString(), text: 'pool is empty', seq: 1 },
    { number: 2, source: 'change', at: null, text: 'src/pay.ts was modified', seq: null },
  ]
  const cause = { explanation: 'x', confidence: 'high' as const, evidence: [1], nextCheck: null }
  await api.db.insert(diagnoses).values([
    { sessionId, version: 1, timeline, causes: [], noAiReason: 'not_configured' },
    { sessionId, version: 2, timeline, causes: [{ ...cause, title: 'No connection' }], noAiReason: 'not_configured' },
  ])
  return sessionId
}

async function person(role: Parameters<typeof api.person>[0]) {
  const made = await api.person(role, projectId)
  const actor = { userId: made.id, orgId: made.caller.me.organization.id, authMethod: 'session' } as const
  const { token } = await createAccessToken(api.db, actor, { name: 'Debug', expiresInDays: 30 })
  const call = (method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) =>
    app.inject({
      method,
      url: `${API_BASE_PATH}${path}`,
      headers: { authorization: `Bearer ${token}` },
      ...(payload ? { payload } : {}),
    })
  return { id: made.id, call }
}

beforeAll(async () => {
  api = await openTestApi()
  bus = new EventBus()
  bus.subscribe(({ event }) => events.push(event))
  server = createServer((request, response) => {
    let text = ''
    request.on('data', (chunk) => (text += chunk))
    request.on('end', async () => {
      const body = JSON.parse(text) as Record<string, unknown>
      calls.push({ path: request.url!, body })
      const answer = JSON.stringify(await orchestrate(request.url!, body))
      response.writeHead(200, { 'content-type': 'application/json' }).end(answer)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  app = buildApp(
    { db: api.db, publicKeys: [], issuer: 'http://localhost:3000' },
    { bus, orchestrator: { url, token: TOKEN } },
  )
})
afterAll(async () => {
  await app?.close()
  server?.closeAllConnections()
  server?.close()
  await api?.close()
})
beforeEach(async () => {
  await api.reset()
  calls = []
  events = []
  projectId = (await api.addProject('DEMO')).id
  owner = await person('owner')
  lead = await person('lead')
  developer = await person('developer')
  other = await person('developer')
  viewer = await person('viewer')
  outsider = await person(null)
  const [run] = await api.db
    .insert(runs)
    .values({
      projectId,
      workflowName: 'Delivery',
      specSnapshot: WORKFLOW_TEMPLATES[0]!,
      driver: 'orchestrator',
      origin: 'web',
      status: 'running',
      userId: developer.id,
      clientId: 'window-1234',
    })
    .returning()
  runId = run!.id
})

const code = (response: { json: () => unknown }) => ApiErrorSchema.parse(response.json()).error
const report = (more: object = {}) => ({
  clientId: 'window-1234',
  id: REPORT_ID,
  runner: 'vitest',
  name: 'Unit tests',
  commitSha: null,
  treeHash: null,
  counts: { passed: 1, failed: 1, skipped: 0, broken: 0 },
  exitCode: 1,
  problem: null,
  isHealthy: null,
  isPartial: false,
  startedAt: AT.toISOString(),
  finishedAt: AT.toISOString(),
  results: [],
  ...more,
})

describe('a test run', () => {
  const send = (who: Person, body: object = report()) =>
    who.call('POST', `/projects/DEMO/runs/${runId}/test-runs`, body)

  it('comes from the person whose run it is, and names its session', async () => {
    const response = await send(developer)
    expect(response.statusCode).toBe(200)
    const receipt = TestReportReceiptSchema.parse(response.json())
    expect(receipt.testRun).toMatchObject({ id: REPORT_ID, failed: 1 })
    expect(receipt.sessionId).not.toBeNull()
    for (const who of [lead, other, viewer]) expect((await send(who)).statusCode).toBe(403)
    expect((await send(outsider)).statusCode).toBe(404)
    expect(calls).toHaveLength(1)
  })

  it('has output only when the project records it', async () => {
    const withCommand = report({ command: 'npm test' })
    expect(code(await send(developer, withCommand))).toBe('capture_off')
    expect(calls).toEqual([])
    await api.db.update(projects).set({ settings: { evidenceCapture: 'extended', evidenceDays: 7 } })
    expect((await send(developer, withCommand)).statusCode).toBe(200)
    expect(calls[0]!.body).toMatchObject({ command: 'npm test', keepDays: 7 })
  })
})

describe('debug sessions', () => {
  it('are read by every member, but a diagnosis only by those who may read output', async () => {
    const id = await addDiagnosed()
    for (const who of [owner, lead, developer, other]) {
      const detail = DebugSessionDetailSchema.parse((await who.call('GET', `${SESSIONS}/${id}`)).json())
      expect(detail.diagnoses.map(({ version }) => version)).toEqual([2, 1])
      expect(detail.failures).toMatchObject([{ name: 'pays', error: 'secret words' }])
      expect(detail.cause).toEqual({ title: 'No connection', confidence: 'high' })
      expect(detail.canWork).toBe(who !== other)
    }
    const response = await viewer.call('GET', `${SESSIONS}/${id}`)
    const detail = DebugSessionDetailSchema.parse(response.json())
    expect(detail).toMatchObject({ diagnoses: [], cause: null, canReadOutput: false, failure: { name: 'pays' } })
    const list = await viewer.call('GET', SESSIONS)
    expect(response.body + list.body).not.toMatch(/secret words|pool is empty|No connection/)
    expect((await outsider.call('GET', `${SESSIONS}/${id}`)).statusCode).toBe(404)
    expect((await outsider.call('GET', SESSIONS)).statusCode).toBe(404)
  })

  it('show one piece of evidence in full, to those who may read output', async () => {
    const id = await addDiagnosed()
    const get = (who: Person, number: string) => who.call('GET', `${SESSIONS}/${id}/evidence/${number}`)
    expect(EvidenceDetailSchema.parse((await get(developer, '1')).json())).toMatchObject({
      content: 'pool is empty',
      kind: 'log',
      status: 'kept',
    })
    expect((await get(developer, '2')).json()).toMatchObject({ content: null, status: null })
    for (const number of ['3', '0', 'x']) expect((await get(developer, number)).statusCode).toBe(404)
    expect((await get(viewer, '1')).statusCode).toBe(403)
    expect((await get(outsider, '1')).statusCode).toBe(404)
  })

  it('come in pages, and by run and status', async () => {
    const ids = [await addSession(), await addSession({ status: 'resolved' }), await addSession()].reverse()
    const list = async (query: string) =>
      DebugSessionListSchema.parse((await developer.call('GET', `${SESSIONS}?${query}`)).json())
    const first = await list('limit=2')
    expect(first.sessions.map(({ session }) => session.id)).toEqual(ids.slice(0, 2))
    const second = await list(`limit=2&before=${first.nextCursor}`)
    expect(second.sessions.map(({ session }) => session.id)).toEqual(ids.slice(2))
    expect(second.nextCursor).toBeNull()
    expect((await list('status=resolved')).sessions).toHaveLength(1)
    expect((await list(`runId=${REPORT_ID}`)).sessions).toEqual([])
    expect((await developer.call('GET', `${SESSIONS}?status=open`)).statusCode).toBe(400)
  })

  it('come by story, and only those of the own runs', async () => {
    const [run] = await api.db.select().from(runs).where(eq(runs.id, runId))
    const values = { projectId: run!.projectId, number: 41, title: 'Pay', createdById: run!.userId }
    const [story] = await api.db.insert(stories).values(values).returning()
    await api.db.update(runs).set({ storyId: story!.id }).where(eq(runs.id, runId))
    const id = await addSession()
    const list = async (who: Person, query: string) =>
      DebugSessionListSchema.parse((await who.call('GET', `${SESSIONS}?${query}`)).json()).sessions
    const [found, ...others] = await list(developer, 'story=41&mine=true')
    expect(others).toEqual([])
    expect(found).toMatchObject({ session: { id }, story: { key: 'DEMO-41', number: 41, title: 'Pay' } })
    expect(found!.run.userId).toBe(run!.userId)
    expect(await list(developer, 'story=42')).toEqual([])
    expect(await list(viewer, 'mine=true')).toEqual([])
    expect(await list(viewer, 'mine=false')).toHaveLength(1)
  })

  it('are started, rated and closed by those who may work on the run', async () => {
    const start = (who: Person) => who.call('POST', SESSIONS, { runId })
    for (const who of [developer, lead]) expect((await start(who)).statusCode).toBe(201)
    for (const who of [other, viewer]) expect((await start(who)).statusCode).toBe(403)
    expect((await start(outsider)).statusCode).toBe(404)
    expect(calls).toHaveLength(2)

    const id = await addDiagnosed()
    const act = (who: Person, action: string, body: object = {}) =>
      who.call('POST', `${SESSIONS}/${id}/${action}`, body)
    const rating = { diagnosisId: REPORT_ID, verdict: 'right', rightCause: 0 }
    expect((await act(viewer, 'close', { status: 'resolved' })).statusCode).toBe(403)
    expect((await act(other, 'rating', rating)).statusCode).toBe(403)
    expect((await act(other, 'diagnose')).statusCode).toBe(403)
    expect((await act(developer, 'rating', { ...rating, rightCause: undefined })).statusCode).toBe(400)
    events = []
    expect((await act(developer, 'rating', rating)).statusCode).toBe(200)
    expect((await act(lead, 'close', { status: 'resolved', resolution: 'Fixed.' })).json()).toMatchObject({
      session: { status: 'resolved' },
    })
    expect(calls.slice(2).map(({ path, body }) => [path, body])).toEqual([
      [`/debug-sessions/${id}/rating`, rating],
      [`/debug-sessions/${id}/close`, { status: 'resolved', resolution: 'Fixed.' }],
    ])
    const common = { type: 'debug.changed', projectKey: 'DEMO', runId, sessionId: id }
    expect(events.filter(({ type }) => type === 'debug.changed')).toEqual([
      { ...common, action: 'rated', actorId: developer.id },
      { ...common, action: 'resolved', actorId: lead.id },
    ])
  })

  it('of another project are not there', async () => {
    const id = await addDiagnosed()
    const elsewhere = await api.addProject('OTHER')
    await api.join(elsewhere.id, developer.id, 'owner')
    const path = `/projects/OTHER/debug/sessions`
    expect((await developer.call('GET', `${path}/${id}`)).statusCode).toBe(404)
    expect((await developer.call('POST', `${path}/${id}/close`, { status: 'resolved' })).statusCode).toBe(404)
    expect((await developer.call('POST', path, { runId })).statusCode).toBe(404)
    expect((await developer.call('GET', path)).json()).toEqual({ sessions: [], nextCursor: null })
  })

  it('have a limit of their own for new diagnoses', async () => {
    const codes = []
    for (let at = 0; at < 31; at++) codes.push((await developer.call('POST', SESSIONS, { runId })).statusCode)
    expect(codes.filter((status) => status === 201)).toHaveLength(30)
    expect(codes.at(-1)).toBe(429)
    expect((await developer.call('GET', SESSIONS)).statusCode).toBe(200)
  })

  it('are announced when the orchestrator says so', async () => {
    const sessionId = await addSession()
    const response = await app.inject({
      method: 'POST',
      url: `/internal/runs/${runId}/changed`,
      headers: { 'x-adlc-internal-token': TOKEN },
      payload: { action: 'diagnosed', debugSessionId: sessionId },
    })
    expect(response.statusCode).toBe(204)
    expect(events).toEqual([
      { type: 'debug.changed', projectKey: 'DEMO', runId, sessionId, action: 'diagnosed', actorId: null },
    ])
  })
})

/** Another run of the project, with one test that failed or passed on a version of the code. */
async function addTested(status: 'passed' | 'failed', treeHash: string | null, more: object = {}) {
  const [source] = await api.db.select().from(runs).where(eq(runs.id, runId))
  const { id, ...values } = source!
  void id
  const [run] = await api.db.insert(runs).values(values).returning()
  const testRunId = randomUUID()
  const failed = status === 'failed' ? 1 : 0
  const times = { startedAt: new Date(), finishedAt: new Date() }
  const about = { ...facts, ...times, failed, passed: 1 - failed, exitCode: failed, treeHash }
  await api.db.insert(testRuns).values({ ...about, id: testRunId, runId: run!.id })
  const signature = failed ? '0123456789abcdef' : null
  const result = { testRunId, seq: 0, file: 'a.test.ts', name: 'pays', status, signature }
  await api.db.insert(testResults).values({ ...result, ...more })
  return { runId: run!.id, testRunId }
}

describe('a failure that was there before', () => {
  const detailOf = async (id: string) =>
    DebugSessionDetailSchema.parse((await developer.call('GET', `${SESSIONS}/${id}`)).json())

  it('is found by its signature, the solved one first, and never in another project', async () => {
    const solved = await addSession({
      ...(await addTested('failed', null)),
      status: 'resolved',
      resolution: 'Closed the pool.',
    })
    const open = await addSession(await addTested('failed', null))
    await addSession(await addTested('failed', null, { signature: 'fedcba9876543210' }))
    const elsewhere = await addTested('failed', null)
    await addSession(elsewhere)
    const other = await api.addProject('OTHER')
    await api.db.update(runs).set({ projectId: other.id }).where(eq(runs.id, elsewhere.runId))

    const { seenBefore } = await detailOf(await addDiagnosed())
    expect(seenBefore.map(({ sessionId, resolution }) => [sessionId, resolution])).toEqual([
      [solved, 'Closed the pool.'],
      [open, null],
    ])
  })

  it('is proposed for the memory once when it is solved, and only if the person wants that', async () => {
    const id = await addDiagnosed()
    const close = (body: object) => developer.call('POST', `${SESSIONS}/${id}/close`, body)
    const again = () => api.db.update(debugSessions).set({ status: 'diagnosed' }).where(eq(debugSessions.id, id))
    for (const body of [
      { status: 'dismissed', resolution: 'Not a problem.' },
      { status: 'resolved' },
      { status: 'resolved', resolution: 'x', remember: false },
    ]) {
      expect((await close(body)).statusCode).toBe(200)
      await again()
    }
    expect(await api.db.select().from(memoryItems)).toEqual([])
    expect(calls.at(-1)!.body).toEqual({ status: 'resolved', resolution: 'x' })

    for (const resolution of ['Closed the pool.', 'Another way.']) {
      expect((await close({ status: 'resolved', resolution })).statusCode).toBe(200)
      await again()
    }
    const items = await api.db.select().from(memoryItems)
    expect(items).toMatchObject([
      { status: 'proposed', source: 'debug', sourceRef: '0123456789abcdef', scope: 'project', kind: 'learning', runId },
    ])
    expect(items[0]!.content).toMatch(/No connection[^]*Closed the pool\./)
    expect(items[0]!.content).not.toMatch(/secret words|pool is empty/)
    // The log of the tests before stays: nothing can delete it.
    const audit = (await api.audit()).filter((entry) => entry.projectId === projectId)
    expect(audit.filter(({ action }) => action === 'memory.proposed')).toHaveLength(1)
  })

  it('needs no embedding model, and a search by meaning is for those who may read output', async () => {
    const id = await addDiagnosed()
    const similar = (who: Person) => who.call('GET', `${SESSIONS}/${id}/similar`)
    expect(SimilarFailuresSchema.parse((await similar(developer)).json())).toEqual({ isSearched: false, items: [] })
    expect((await similar(viewer)).statusCode).toBe(403)
    expect((await similar(outsider)).statusCode).toBe(404)
  })
})

describe('flaky tests', () => {
  const list = async () =>
    FlakyTestListSchema.parse((await viewer.call('GET', '/projects/DEMO/debug/flaky-tests')).json()).tests

  it('passed and failed on the same code, in two runs or through a retry', async () => {
    await addTested('passed', 'a')
    await addTested('failed', 'a')
    await addTested('passed', 'a')
    await addTested('passed', 'b', { name: 'ships', retries: 1 })
    expect((await list()).map(({ name, runs, failed }) => [name, runs, failed]).sort()).toEqual([
      ['pays', 3, 1],
      ['ships', 1, 1],
    ])
    const { flaky } = DebugSessionDetailSchema.parse(
      (await developer.call('GET', `${SESSIONS}/${await addSession(await addTested('failed', 'c'))}`)).json(),
    )
    expect(flaky).toMatchObject([{ name: 'pays', file: 'a.test.ts', runs: 3, failed: 1 }])
  })

  it('are not those that were fixed, of unknown code, or of a run that was stopped', async () => {
    await addTested('failed', 'a')
    await addTested('passed', 'b')
    await addTested('failed', null, { name: 'unknown' })
    await addTested('passed', null, { name: 'unknown' })
    const stopped = await addTested('failed', 'c', { name: 'stopped' })
    await api.db.update(testRuns).set({ exitCode: null }).where(eq(testRuns.id, stopped.testRunId))
    await addTested('passed', 'c', { name: 'stopped' })
    // The same name twice in one run, as with two browsers.
    const twice = await addTested('failed', 'd', { name: 'twice' })
    await api.db
      .insert(testResults)
      .values({ testRunId: twice.testRunId, seq: 1, file: 'a.test.ts', name: 'twice', status: 'passed' })
    expect(await list()).toEqual([])
    expect((await outsider.call('GET', '/projects/DEMO/debug/flaky-tests')).statusCode).toBe(404)
  })
})

it('lets owners and leads say how the project is tested, and keeps the command out of the audit log', async () => {
  const put = (who: Person, body: object = COMMANDS) => who.call('PUT', SETTINGS, body)
  for (const who of [developer, viewer]) expect((await put(who)).statusCode).toBe(403)
  expect((await put(outsider)).statusCode).toBe(404)
  expect((await put(lead, { commands: [{ name: 'x' }] })).statusCode).toBe(400)
  await api.db.update(projects).set({ settings: { evidenceDays: 7 } })
  expect((await put(lead)).statusCode).toBe(200)
  // Saving the same again is no change.
  expect((await put(owner)).statusCode).toBe(200)
  expect((await viewer.call('GET', SETTINGS)).json()).toMatchObject(COMMANDS)
  const [project] = await api.db.select().from(projects).where(eq(projects.id, projectId))
  expect(project!.settings).toMatchObject({ evidenceDays: 7 })
  expect(testSettingsOf(project!.settings).commands).toHaveLength(1)
  const audit = (await api.audit()).filter((entry) => entry.projectId === projectId)
  expect(audit).toMatchObject([{ action: 'project.test_settings_changed', after: { commands: ['Unit tests'] } }])
  expect(JSON.stringify(audit)).not.toContain('blue-horse')
})
