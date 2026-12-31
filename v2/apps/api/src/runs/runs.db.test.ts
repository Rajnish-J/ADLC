import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  API_BASE_PATH,
  ApiErrorSchema,
  MyRunListSchema,
  NotificationListSchema,
  PlatformEventSchema,
  RecordingListSchema,
  RunDetailSchema,
  RunListSchema,
  RunOpinionsSchema,
  RunSchema,
  type RunStatus,
  type WorkflowSpec,
} from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { buildApp } from '../app.js'
import { createAccessToken } from '../auth/tokens.js'
import { WORKFLOW_TEMPLATES } from '../db/catalog.js'
import { EventBus, type BusItem } from '../events/bus.js'
import {
  organizations,
  projectMembers,
  projects,
  runChanges,
  runEvaluations,
  runEvents,
  runs,
  runSteps,
  stories,
  storyTasks,
  workflows,
} from '../db/schema.js'

const TOKEN = 'test-orchestrator-token'
const RUNS = '/projects/DEMO/runs'
const SPEC: WorkflowSpec = WORKFLOW_TEMPLATES[0]!

interface Call {
  method: string
  path: string
  headers: IncomingHttpHeaders
  body: Record<string, unknown>
}

let api: Awaited<ReturnType<typeof openTestApi>>
let app: ReturnType<typeof buildApp>
let server: Server
let bus: EventBus
let events: BusItem['event'][]
let orchestratorUrl: string
let calls: Call[]
/** What the fake orchestrator answers next. Unset, it does what the real one would. */
let answer: { status: number; body: string } | null
let projectId: string
let workflowId: string
let storyId: string
type Person = Awaited<ReturnType<typeof person>>
let lead: Person
let developer: Person
let other: Person
let viewer: Person
let outsider: Person

/** Stands in for the orchestrator: it writes the run tables the way the lifecycle does. */
async function orchestrate({ method, path, headers, body }: Call): Promise<object> {
  if (path === '/runs') {
    const { projectId, storyId, taskId, workflowId, harness, prompt, model } = body as Record<string, string>
    const [run] = await api.db
      .insert(runs)
      .values({
        projectId: projectId!,
        storyId,
        taskId,
        workflowId,
        harness,
        prompt,
        model,
        userId: headers['x-adlc-user-id'] as string,
        workflowName: 'Delivery',
        specSnapshot: SPEC,
        driver: 'orchestrator',
        origin: 'web',
        status: 'requested',
      })
      .returning()
    return { runId: run!.id }
  }
  if (path.startsWith('/harness-windows/') || path.endsWith('/submit') || path.endsWith('/changes')) return {}
  if (path.endsWith('/evidence')) {
    return method === 'DELETE' ? { deleted: true } : { added: (body.events as unknown[]).length }
  }
  if (path.endsWith('/retry')) {
    const parentRunId = path.split('/')[2]!
    const [parent] = await api.db.select().from(runs).where(eq(runs.id, parentRunId))
    const { id: _id, ...values } = parent!
    void _id
    const more = { parentRunId, fromStepId: body.stepId as string, status: 'requested' as const }
    const [run] = await api.db
      .insert(runs)
      .values({ ...values, ...more, userId: headers['x-adlc-user-id'] as string })
      .returning()
    return { runId: run!.id }
  }
  if (path.endsWith('/next')) return { status: 'handoff', harness: 'copilot' }
  const [, , runId, action] = path.split('/')
  const status: RunStatus =
    action === 'cancel' ? 'cancelled' : action === 'claim' ? 'awaiting_approval' : body.approved ? 'running' : 'failed'
  await api.db.update(runs).set({ status }).where(eq(runs.id, runId!))
  return { runId }
}

async function person(role: Parameters<typeof api.person>[0]) {
  const made = await api.person(role, projectId)
  const actor = { userId: made.id, orgId: made.caller.me.organization.id, authMethod: 'session' } as const
  const { token } = await createAccessToken(api.db, actor, { name: 'Runs', expiresInDays: 30 })
  const bearer = `Bearer ${token}`
  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object) =>
    app.inject({
      method,
      url: `${API_BASE_PATH}${path}`,
      headers: { authorization: bearer },
      ...(payload ? { payload } : {}),
    })
  return { id: made.id, bearer, call }
}

const appWith = (url: string, timeoutMs?: number) =>
  buildApp(
    { db: api.db, publicKeys: [], issuer: 'http://localhost:3000' },
    { bus, orchestrator: { url, token: TOKEN, ...(timeoutMs ? { timeoutMs } : {}) } },
  )

beforeAll(async () => {
  api = await openTestApi()
  bus = new EventBus()
  bus.subscribe(({ event }) => events.push(event))
  server = createServer((request, response) => {
    let text = ''
    request.on('data', (chunk) => (text += chunk))
    request.on('end', async () => {
      const call = { method: request.method!, path: request.url!, headers: request.headers, body: JSON.parse(text) }
      calls.push(call)
      if (answer?.status === 0) return
      const reply = answer ?? { status: 200, body: JSON.stringify(await orchestrate(call)) }
      response.writeHead(reply.status, { 'content-type': 'application/json' }).end(reply.body)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  orchestratorUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  app = appWith(orchestratorUrl)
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
  answer = null
  projectId = (await api.addProject('DEMO')).id
  lead = await person('lead')
  developer = await person('developer')
  other = await person('developer')
  viewer = await person('viewer')
  outsider = await person(null)
  const [workflow] = await api.db.insert(workflows).values({ projectId, name: 'Delivery', spec: SPEC }).returning()
  workflowId = workflow!.id
  const [story] = await api.db
    .insert(stories)
    .values({ projectId, number: 1, title: 'Login', assigneeId: developer.id })
    .returning()
  storyId = story!.id
})

const start = (who: Person, input: object = {}) =>
  who.call('POST', RUNS, { workflowId, harness: 'claude-code', storyNumber: 1, ...input })
const started = async (who: Person = developer) => {
  const response = await start(who)
  expect(response.statusCode).toBe(201)
  return RunSchema.parse(response.json())
}
// The audit log cannot be emptied, so only the entries of this test's project count.
const runActions = async () => (await api.audit()).filter((entry) => entry.projectId === projectId)
const code = (response: { json: () => unknown }) => ApiErrorSchema.parse(response.json()).error

async function addRun(values: Partial<typeof runs.$inferInsert> = {}) {
  const [run] = await api.db
    .insert(runs)
    .values({
      projectId,
      storyId,
      workflowId,
      workflowName: 'Delivery',
      specSnapshot: SPEC,
      driver: 'orchestrator',
      origin: 'web',
      status: 'running',
      userId: developer.id,
      ...values,
    })
    .returning()
  return run!
}

it('takes a run through start, claim, approval and cancel, and records and announces each', async () => {
  const run = await started()
  expect(run).toMatchObject({ status: 'requested', userId: developer.id, storyId, harness: 'claude-code' })
  expect(calls[0]).toMatchObject({
    path: '/runs',
    headers: { 'x-adlc-internal-token': TOKEN, 'x-adlc-user-id': developer.id },
    body: { projectId, storyId, taskId: null, workflowId, harness: 'claude-code', prompt: null, clientId: null },
  })

  const claimed = await developer.call('POST', `${RUNS}/${run.id}/claim`, { clientId: 'window-1234' })
  expect(claimed.json()).toMatchObject({ status: 'awaiting_approval' })
  const approved = await lead.call('POST', `${RUNS}/${run.id}/approval`, { stepId: 'plan-1', approved: true })
  expect(approved.json()).toMatchObject({ status: 'running' })
  const cancelled = await developer.call('POST', `${RUNS}/${run.id}/cancel`)
  expect(cancelled.json()).toMatchObject({ status: 'cancelled' })

  expect(calls.slice(1).map(({ path, body }) => [path, body])).toEqual([
    [`/runs/${run.id}/claim`, { clientId: 'window-1234' }],
    [`/runs/${run.id}/approval`, { stepId: 'plan-1', approved: true, comment: null }],
    [`/runs/${run.id}/cancel`, { reason: null }],
  ])
  const audit = await runActions()
  expect(audit.map(({ action, actorId }) => [action, actorId])).toEqual([
    ['run.started', developer.id],
    ['run.claimed', developer.id],
    ['run.approved', lead.id],
    ['run.cancelled', developer.id],
  ])
  expect(audit.every(({ targetId }) => targetId === run.id)).toBe(true)
  const common = { projectKey: 'DEMO', runId: run.id }
  expect(events).toEqual([
    { ...common, type: 'run.changed', action: 'started', actorId: developer.id },
    { ...common, type: 'run.changed', action: 'claimed', actorId: developer.id },
    { ...common, type: 'run.changed', action: 'approved', actorId: lead.id },
    { ...common, type: 'step.changed', action: 'approved', actorId: lead.id, stepId: 'plan-1' },
    { ...common, type: 'run.changed', action: 'cancelled', actorId: developer.id },
  ])
})

it('tries again from a step of an earlier run, in a folder with its files', async () => {
  const parent = await addRun({ status: 'failed' })
  const retry = (who: Person, input: object = {}) =>
    who.call('POST', `${RUNS}/${parent.id}/retry`, { fromStepId: 'build-1', ...input })
  // Whoever may start a run on the story may do it: here the assignee and a lead.
  expect((await retry(viewer)).statusCode).toBe(403)
  expect((await retry(other)).statusCode).toBe(403)
  expect((await retry(outsider)).statusCode).toBe(404)
  expect((await retry(lead, { fromStepId: undefined })).statusCode).toBe(400)
  expect(calls).toEqual([])

  const response = await retry(developer, { instruction: 'Keep hunter2', model: 'other', workflow: 'current' })
  expect(response.statusCode).toBe(201)
  const run = RunSchema.parse(response.json())
  expect(run).toMatchObject({ parentRunId: parent.id, fromStepId: 'build-1', userId: developer.id })
  expect(calls[0]).toMatchObject({
    path: `/runs/${parent.id}/retry`,
    body: { stepId: 'build-1', instruction: 'Keep hunter2', harness: null, model: 'other', workflow: 'current' },
  })
  const [entry] = await runActions()
  expect(entry).toMatchObject({ action: 'run.retried', targetId: run.id, after: { parentRunId: parent.id } })
  expect(JSON.stringify(entry)).not.toContain('hunter2')

  const claim = (input: object) =>
    developer.call('POST', `${RUNS}/${run.id}/claim`, { clientId: 'window-1234', ...input })
  const early = await claim({})
  expect([early.statusCode, code(early)]).toEqual([409, 'not_restored'])
  expect((await claim({ restored: true })).statusCode).toBe(200)
  expect(calls.at(-1)!.body).toEqual({ clientId: 'window-1234' })
})

it('records a rejection and keeps the prompt out of the audit log', async () => {
  const response = await start(developer, { storyNumber: undefined, prompt: 'password is hunter2' })
  expect(response.statusCode).toBe(201)
  const { id } = RunSchema.parse(response.json())
  const rejected = await lead.call('POST', `${RUNS}/${id}/approval`, { stepId: 's', approved: false, comment: 'No.' })
  expect(rejected.json()).toMatchObject({ status: 'failed' })
  const audit = await runActions()
  expect(audit.map(({ action }) => action)).toEqual(['run.started', 'run.rejected'])
  expect(JSON.stringify(audit)).not.toContain('hunter2')
})

it('lets only those who may do it change a run, without asking the orchestrator', async () => {
  const run = await addRun({ status: 'awaiting_approval' })
  const change = (who: Person, action: string, body: object = {}) =>
    who.call('POST', `${RUNS}/${run.id}/${action}`, body)
  const approval = { stepId: 'plan-1', approved: true }
  const claim = { clientId: 'window-1234' }

  for (const response of [
    await start(viewer),
    await start(other),
    await change(other, 'cancel'),
    await change(viewer, 'cancel'),
    await change(developer, 'approval', approval),
    await change(viewer, 'approval', approval),
    await change(lead, 'claim', claim),
    await change(other, 'claim', claim),
  ]) {
    expect(response.statusCode).toBe(403)
  }
  for (const response of [
    await start(outsider),
    await change(outsider, 'cancel'),
    await change(outsider, 'approval', approval),
    await change(outsider, 'claim', claim),
    await outsider.call('GET', RUNS),
    await outsider.call('GET', `${RUNS}/${run.id}`),
  ]) {
    expect(response.statusCode).toBe(404)
  }
  const anonymous = await app.inject({ method: 'POST', url: `${API_BASE_PATH}${RUNS}/${run.id}/cancel` })
  expect(anonymous.statusCode).toBe(401)
  expect(calls).toEqual([])
  expect(await runActions()).toEqual([])
})

it('lets the person who started the run answer only what their own rules ask', async () => {
  const asks = (answeredBy: 'starter' | 'lead') => ({
    status: 'awaiting_approval' as const,
    pendingApproval: { stepId: 'build-1', kind: 'policy' as const, question: 'Go on?', context: null, answeredBy },
  })
  const answer = async (who: Person, values: Parameters<typeof addRun>[0], body: object = {}) => {
    const run = await addRun(values)
    const path = `${RUNS}/${run.id}/approval`
    return (await who.call('POST', path, { stepId: 'build-1', approved: true, ...body })).statusCode
  }
  const own = { userId: developer.id }
  expect(await answer(developer, { ...own, ...asks('starter') })).toBe(200)
  expect(calls.at(-1)!.body).toEqual({ stepId: 'build-1', kind: 'policy', approved: true, comment: null })
  expect(await answer(lead, { ...own, ...asks('starter') })).toBe(200)
  expect(await answer(lead, { ...own, ...asks('lead') }, { kind: 'policy' })).toBe(200)
  const before = calls.length
  expect(await answer(developer, { ...own, ...asks('lead') })).toBe(403)
  expect(await answer(other, { ...own, ...asks('starter') })).toBe(403)
  // Somebody who may only look any more cannot answer about their old run either.
  expect(await answer(viewer, { userId: viewer.id, ...asks('starter') })).toBe(403)
  expect(calls).toHaveLength(before)

  // The orchestrator hears what the person meant, and refuses it when the run waits for something else.
  await answer(lead, { ...own, ...asks('lead') }, { kind: 'plan' })
  expect(calls.at(-1)!.body).toMatchObject({ kind: 'plan' })
  expect((await runActions()).at(-1)).toMatchObject({ action: 'run.approved', after: { kind: 'plan' } })
})

it('tells the leads and owners once that a run waits for them because of a rule', async () => {
  const owner = await person('owner')
  const pendingApproval = { stepId: 'build-1', kind: 'policy' as const, question: 'Go on?', context: 'db/1.sql' }
  const run = await addRun({ userId: lead.id, status: 'awaiting_approval', pendingApproval })
  const told = async (who: Person) =>
    NotificationListSchema.parse((await who.call('GET', '/notifications')).json()).notifications.filter(
      // The tokens of the test are told as well.
      ({ kind }) => kind !== 'token.created',
    )
  for (let time = 0; time < 2; time++) {
    expect((await report(run.id, { action: 'awaiting_approval' })).statusCode).toBe(204)
  }
  const data = { projectKey: 'DEMO', runId: run.id, stepId: 'build-1', workflowName: run.workflowName }
  expect(await told(owner)).toMatchObject([{ kind: 'run.waiting', data }])
  for (const who of [lead, developer, viewer]) expect(await told(who)).toEqual([])

  const plan = { ...pendingApproval, kind: 'plan' as const }
  for (const values of [
    { pendingApproval: plan },
    { pendingApproval: { ...pendingApproval, answeredBy: 'starter' as const } },
    { pendingApproval, status: 'running' as const },
  ]) {
    const quiet = await addRun({ userId: developer.id, status: 'awaiting_approval', ...values })
    await report(quiet.id, { action: 'awaiting_approval' })
  }
  expect(await told(owner)).toHaveLength(1)
})

it('refuses a request that is not valid, or names something outside the project', async () => {
  for (const input of [{ storyNumber: undefined }, { storyNumber: undefined, taskNumber: 1, prompt: 'x' }]) {
    expect((await start(lead, input)).statusCode).toBe(400)
  }
  const elsewhere = await api.addProject('OTHER')
  const [foreign] = await api.db
    .insert(workflows)
    .values({ projectId: elsewhere.id, name: 'Theirs', spec: SPEC })
    .returning()
  for (const input of [{ workflowId: foreign!.id }, { storyNumber: 9 }, { taskNumber: 9 }]) {
    expect((await start(lead, input)).statusCode).toBe(404)
  }
  const theirs = await addRun({ projectId: elsewhere.id, storyId: null })
  for (const id of [theirs.id, 'not-a-uuid']) {
    expect((await lead.call('GET', `${RUNS}/${id}`)).statusCode).toBe(404)
    expect((await lead.call('POST', `${RUNS}/${id}/cancel`)).statusCode).toBe(404)
  }
  expect(calls).toEqual([])
})

it('starts a run of a task and of a workflow template', async () => {
  const [task] = await api.db.insert(storyTasks).values({ storyId, number: 1, title: 'Form' }).returning()
  const [template] = await api.db
    .insert(workflows)
    .values({ projectId: null, name: `Template ${projectId}`, spec: SPEC })
    .returning()
  const response = await start(lead, { taskNumber: 1, workflowId: template!.id })
  expect(response.statusCode).toBe(201)
  expect(response.json()).toMatchObject({ taskId: task!.id, workflowId: template!.id })
  await api.db.delete(workflows).where(eq(workflows.id, template!.id))
})

it('passes a refusal of the orchestrator on, and records nothing', async () => {
  const run = await addRun()
  const refusal = { error: 'missing_harnesses', message: 'Install Copilot.', details: { missing: ['copilot'] } }
  answer = { status: 409, body: JSON.stringify(refusal) }
  for (const response of [await start(developer), await developer.call('POST', `${RUNS}/${run.id}/cancel`)]) {
    expect(response.statusCode).toBe(409)
    expect(response.json()).toEqual(refusal)
  }
  expect(await runActions()).toEqual([])
})

it('answers 502 to an answer it cannot use, and never passes on a 401', async () => {
  for (const reply of [
    { status: 401, body: JSON.stringify({ error: 'unauthorized', message: 'No.' }) },
    { status: 404, body: JSON.stringify({ detail: 'Not Found' }) },
    { status: 500, body: 'Internal Server Error' },
    { status: 200, body: '{}' },
  ]) {
    answer = reply
    const response = await start(developer)
    expect([response.statusCode, code(response)]).toEqual([502, 'bad_gateway'])
  }
  expect(await runActions()).toEqual([])
})

it('answers 503 when the orchestrator is not there, is too slow or is not set up', async () => {
  answer = { status: 0, body: '' }
  const unset = buildApp({ db: api.db, publicKeys: [], issuer: 'http://localhost:3000' })
  for (const failing of [appWith(orchestratorUrl, 100), appWith('http://127.0.0.1:1'), unset]) {
    const response = await failing.inject({
      method: 'POST',
      url: `${API_BASE_PATH}${RUNS}`,
      headers: { authorization: developer.bearer },
      payload: { workflowId, harness: 'claude-code', storyNumber: 1 },
    })
    expect([response.statusCode, code(response)]).toEqual([503, 'orchestrator_unavailable'])
    await failing.close()
  }
  expect(await runActions()).toEqual([])
})

it('shows a run with its steps, events, evaluations and changes, in order', async () => {
  const run = await addRun()
  const runId = run.id
  expect(RunDetailSchema.parse((await viewer.call('GET', `${RUNS}/${runId}`)).json())).toMatchObject({
    steps: [],
    events: [],
    eventsTruncated: false,
    evaluations: [],
    changes: null,
  })
  const step = (stepId: string, seq: number) => ({
    runId,
    stepId,
    seq,
    nodeId: stepId,
    kind: 'agent' as const,
    label: stepId,
    status: 'succeeded' as const,
  })
  await api.db.insert(runSteps).values([step('two', 1), step('one', 0)])
  await api.db
    .insert(runEvents)
    .values(Array.from({ length: 1_001 }, (_, seq) => ({ runId, seq, at: new Date(), type: 'usage' as const })))
  await api.db.insert(runEvaluations).values({ runId, stepId: 'two', evaluator: 'quality', pass: true, required: true })
  await api.db.insert(runChanges).values({ runId, branch: 'feat/login', additions: 3 })

  const detail = RunDetailSchema.parse((await viewer.call('GET', `${RUNS}/${runId}`)).json())
  expect(detail.run.id).toBe(runId)
  expect(detail.steps.map(({ stepId }) => stepId)).toEqual(['one', 'two'])
  expect(detail.events).toHaveLength(1_000)
  expect([detail.events[0]!.seq, detail.events.at(-1)!.seq, detail.eventsTruncated]).toEqual([1, 1_000, true])
  expect(detail.evaluations).toMatchObject([{ evaluator: 'quality', pass: true }])
  expect(detail.changes).toMatchObject({ branch: 'feat/login', additions: 3 })
})

it('lists the runs of a project, newest first, in pages and filtered', async () => {
  const at = (day: number) => new Date(Date.UTC(2026, 0, day))
  const first = await addRun({ createdAt: at(1), status: 'completed' })
  const second = await addRun({ createdAt: at(2), storyId: null })
  const third = await addRun({ createdAt: at(2), storyId: null })
  const newest = [second.id, third.id].sort().reverse()
  const list = async (query = '') => RunListSchema.parse((await viewer.call('GET', `${RUNS}${query}`)).json())
  const ids = async (query = '') => (await list(query)).runs.map(({ id }) => id)

  expect(await ids()).toEqual([...newest, first.id])
  const page = await list('?limit=1')
  expect(page.nextCursor).toBe(newest[0])
  expect(await ids(`?before=${page.nextCursor}`)).toEqual([newest[1], first.id])
  expect((await list('?limit=3')).nextCursor).toBeNull()
  expect(await ids('?status=completed')).toEqual([first.id])
  expect(await ids('?storyNumber=1')).toEqual([first.id])
  expect(await ids('?storyNumber=9')).toEqual([])
  expect((await viewer.call('GET', `${RUNS}?status=nope`)).statusCode).toBe(400)
  await api.db.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, projectId))
  expect((await viewer.call('GET', RUNS)).statusCode).toBe(404)
})

it('lists the latest runs of every project the caller may see', async () => {
  const at = (day: number) => new Date(Date.UTC(2026, 0, day))
  const joined = await api.addProject('JOINED')
  const hidden = await api.addProject('HIDDEN')
  const archived = await api.addProject('OLD')
  for (const { id } of [joined, archived]) await api.join(id, viewer.id, 'viewer')
  await api.db.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, archived.id))
  const [elsewhere] = await api.db
    .insert(organizations)
    .values({ name: 'Elsewhere', slug: `elsewhere-${projectId}` })
    .returning()
  const [foreign] = await api.db
    .insert(projects)
    .values({ orgId: elsewhere!.id, key: 'FOREIGN', name: 'Foreign' })
    .returning()

  const withStory = await addRun({ createdAt: at(1) })
  const quickFix = await addRun({ projectId: joined.id, storyId: null, workflowId: null, createdAt: at(2) })
  // Newer than the visible ones, so that they would fill the page if they counted.
  const others = []
  for (const { id } of [hidden, archived, foreign!]) {
    others.push(await addRun({ projectId: id, storyId: null, workflowId: null, createdAt: at(3) }))
  }

  const list = async (who: { call: Person['call'] }, query = '') =>
    MyRunListSchema.parse((await who.call('GET', `/me/runs${query}`)).json()).runs
  expect((await list(viewer)).map(({ run, projectKey, story }) => [run.id, projectKey, story])).toEqual([
    [quickFix.id, 'JOINED', null],
    [withStory.id, 'DEMO', { key: 'DEMO-1', title: 'Login' }],
  ])
  expect((await list(viewer, '?limit=1')).map(({ run }) => run.id)).toEqual([quickFix.id])
  expect(await list(outsider)).toEqual([])

  // An org admin sees every active project of their own organization.
  const admin = await api.person(null, undefined, 'org_admin')
  const seen = (await list({ call: admin.call as Person['call'] })).map(({ run }) => run.id)
  expect(seen).toEqual([others[0]!.id, quickFix.id, withStory.id])

  for (const query of ['?limit=0', '?limit=101', '?status=running']) {
    expect((await viewer.call('GET', `/me/runs${query}`)).statusCode).toBe(400)
  }
  expect((await app.inject({ url: `${API_BASE_PATH}/me/runs` })).statusCode).toBe(401)
})

it('keeps the tries of a benchmark out of every list, and from those who may not see benchmarks', async () => {
  const work = await addRun()
  const attempt = await addRun({ storyId: null, purpose: 'benchmark' })
  for (const who of [lead, developer]) {
    const { runs: listed } = RunListSchema.parse((await who.call('GET', RUNS)).json())
    const { runs: mine } = MyRunListSchema.parse((await who.call('GET', '/me/runs')).json())
    const { recordings } = RecordingListSchema.parse((await who.call('GET', '/projects/DEMO/recordings')).json())
    expect(
      [listed, mine.map(({ run }) => run), recordings.map(({ run }) => run)].map((all) => all.map((r) => r.id)),
    ).toEqual([[work.id], [work.id], [work.id]])
  }
  for (const path of ['', '/recording', '/recording/about', '/recording/insights', '/history']) {
    expect((await lead.call('GET', `${RUNS}/${attempt.id}${path}`)).statusCode, path).toBe(200)
    expect((await developer.call('GET', `${RUNS}/${attempt.id}${path}`)).statusCode, path).toBe(404)
  }
})

it('takes what each person thinks of a run, and lets them change only that', async () => {
  const run = await addRun({ status: 'completed' })
  const path = `${RUNS}/${run.id}/feedback`
  const opinions = async (who: Person) =>
    RunDetailSchema.parse((await who.call('GET', `${RUNS}/${run.id}`)).json()).feedback
  expect(await opinions(developer)).toEqual({ up: 0, down: 0, comments: [], mine: null })

  expect((await viewer.call('PUT', path, { rating: 1 })).statusCode).toBe(200)
  const said = await developer.call('PUT', path, { rating: -1, comment: ' It removed a test. ' })
  expect(RunOpinionsSchema.parse(said.json())).toEqual({
    up: 1,
    down: 1,
    comments: [],
    mine: { rating: -1, comment: 'It removed a test.' },
  })
  // Others read the comment, and not whose it is.
  const seen = await opinions(lead)
  expect(seen).toEqual({
    up: 1,
    down: 1,
    comments: [{ rating: -1, comment: 'It removed a test.' }],
    mine: null,
  })
  expect(JSON.stringify(seen)).not.toContain(developer.id)

  await developer.call('PUT', path, { rating: 1 })
  expect(await opinions(lead)).toMatchObject({ up: 2, down: 0, comments: [] })
  // Taking back what was never said changes nothing.
  expect((await lead.call('DELETE', path)).statusCode).toBe(204)
  expect((await developer.call('DELETE', path)).statusCode).toBe(204)
  expect(await opinions(lead)).toMatchObject({ up: 1, down: 0 })

  for (const bad of [{}, { rating: 0 }, { rating: 5 }, { rating: 1, userId: lead.id }]) {
    expect((await developer.call('PUT', path, bad)).statusCode).toBe(400)
  }
  expect((await outsider.call('PUT', path, { rating: 1 })).statusCode).toBe(404)
  const audit = await runActions()
  expect(audit.map(({ action, actorId }) => [action, actorId])).toEqual([
    ['run.rated', viewer.id],
    ['run.rated', developer.id],
    ['run.rated', developer.id],
    ['run.unrated', developer.id],
  ])
  expect(JSON.stringify(audit)).not.toContain('removed a test')
})

const report = (runId: string, payload: object, token: string | null = TOKEN) =>
  app.inject({
    method: 'POST',
    url: `/internal/runs/${runId}/changed`,
    headers: token === null ? {} : { 'x-adlc-internal-token': token },
    payload,
  })

it('takes reports of changes from the orchestrator only', async () => {
  const run = await addRun()
  for (const token of [null, 'wrong', developer.bearer]) {
    expect((await report(run.id, { action: 'completed' }, token)).statusCode).toBe(401)
  }
  for (const id of ['00000000-0000-4000-8000-000000000000', 'nope']) {
    expect((await report(id, { action: 'completed' })).statusCode).toBe(404)
  }
  expect((await report(run.id, {})).statusCode).toBe(400)
  expect(events).toEqual([])
})

it('streams run and step events to those who may see the project, and to nobody else', async () => {
  const run = await addRun()
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  const leaving = new AbortController()
  const listen = async (who: Person) => {
    const headers = { authorization: who.bearer }
    const response = await fetch(`${url}${API_BASE_PATH}/events`, { headers, signal: leaving.signal })
    const stream = { text: '' }
    const decoder = new TextDecoder()
    void (async () => {
      for await (const chunk of response.body!) stream.text += decoder.decode(chunk as Uint8Array, { stream: true })
    })().catch(() => {})
    const received = () =>
      [...stream.text.matchAll(/^data: (.+)$/gm)].map((match) => PlatformEventSchema.parse(JSON.parse(match[1]!)))
    await vi.waitFor(() => expect(received()).toHaveLength(1))
    return received
  }
  const outside = await listen(outsider)
  const inside = await listen(viewer)

  expect((await report(run.id, { action: 'completed' })).statusCode).toBe(204)
  expect((await report(run.id, { action: 'completed', stepId: 'plan-1' })).statusCode).toBe(204)

  const common = { projectKey: 'DEMO', runId: run.id, action: 'completed', actorId: null }
  await vi.waitFor(() =>
    expect(inside().slice(1)).toEqual([
      { ...common, type: 'run.changed' },
      { ...common, type: 'step.changed', stepId: 'plan-1' },
    ]),
  )
  expect(outside()).toEqual([{ type: 'ready' }])
  leaving.abort()
})

const WINDOW = '/harness-windows/window-1234'
const windowCall = (who: Person, method: 'PUT' | 'DELETE', path: string, payload?: object) =>
  app.inject({
    method,
    url: `${API_BASE_PATH}${path}`,
    headers: { authorization: who.bearer },
    ...(payload ? { payload } : {}),
  })

it("tells the orchestrator about the caller's own VS Code windows", async () => {
  expect((await windowCall(developer, 'PUT', WINDOW, { harnesses: ['copilot'] })).statusCode).toBe(204)
  expect((await windowCall(developer, 'DELETE', WINDOW)).statusCode).toBe(204)
  expect(calls.map(({ method, path, headers }) => [method, path, headers['x-adlc-user-id']])).toEqual([
    ['PUT', WINDOW, developer.id],
    ['DELETE', WINDOW, developer.id],
  ])
  expect(calls[0]!.body).toEqual({ harnesses: ['copilot'] })

  calls = []
  expect((await windowCall(developer, 'PUT', WINDOW, { harnesses: [] })).statusCode).toBe(400)
  expect((await windowCall(developer, 'PUT', '/harness-windows/short', { harnesses: ['x'] })).statusCode).toBe(400)
  expect((await app.inject({ method: 'DELETE', url: `${API_BASE_PATH}${WINDOW}` })).statusCode).toBe(401)
  expect(calls).toEqual([])
})

it('passes the steps of a run to and from the person who started it, and nobody else', async () => {
  const run = await addRun()
  const assignmentId = '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33'
  const next = `${RUNS}/${run.id}/next`
  const submit = `${RUNS}/${run.id}/assignments/${assignmentId}/submit`
  const asked = { clientId: 'window-1234', harness: 'claude-code' }
  const result = { clientId: 'window-1234', output: 'Done' }

  for (const who of [lead, other, viewer]) {
    expect((await who.call('POST', next, asked)).statusCode).toBe(403)
    expect((await who.call('POST', submit, result)).statusCode).toBe(403)
  }
  expect((await outsider.call('POST', next, asked)).statusCode).toBe(404)
  expect((await developer.call('POST', next, { clientId: 'window-1234' })).statusCode).toBe(400)
  expect((await developer.call('POST', submit, { clientId: 'window-1234' })).statusCode).toBe(400)
  expect((await developer.call('POST', submit.replace(assignmentId, 'nope'), result)).statusCode).toBe(404)
  expect(calls).toEqual([])

  expect((await developer.call('POST', next, asked)).json()).toEqual({ status: 'handoff', harness: 'copilot' })
  expect((await developer.call('POST', submit, result)).statusCode).toBe(204)
  expect(calls.map(({ path, body }) => [path, body])).toEqual([
    [`/runs/${run.id}/next`, asked],
    [`/runs/${run.id}/assignments/${assignmentId}/submit`, result],
  ])

  answer = { status: 409, body: JSON.stringify({ error: 'other_window', message: 'Another window.' }) }
  expect(code(await developer.call('POST', next, asked))).toBe('other_window')
  answer = { status: 200, body: '{}' }
  expect(code(await developer.call('POST', next, asked))).toBe('bad_gateway')
  // The steps are recorded by the orchestrator, not in the audit log.
  expect(await runActions()).toEqual([])
})

const FACT = {
  id: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33',
  at: '2026-12-22T09:00:00.000Z',
  type: 'command.finished',
  exitCode: 1,
}
const batch = (...items: object[]) => ({ clientId: 'window-1234', items })
/** News about evidence comes a moment later, so that of an earlier test can still arrive. */
const eventsOf = (runId: string) => events.filter((event) => 'runId' in event && event.runId === runId)

it('gives the evidence of a run back in order, with what became of its content', async () => {
  const { id: runId } = await addRun()
  const content = { status: 'expired', artifactId: null, kind: 'output', truncated: false }
  const evidenceId = FACT.id
  const at = new Date(FACT.at)
  await api.db.insert(runEvents).values([
    { runId, seq: 1, at, type: 'command.finished', summary: 'npm test', data: { exitCode: 1, content }, evidenceId },
    // A clock that was set back does not change the order.
    { runId, seq: 0, at: new Date(at.getTime() + 60_000), type: 'step.started' },
  ])
  const again = { runId, seq: 2, at, type: 'command.finished' as const, evidenceId }
  await expect(api.db.insert(runEvents).values(again)).rejects.toThrow()

  const detail = (await viewer.call('GET', `${RUNS}/${runId}`)).json()
  expect(RunDetailSchema.parse(detail).events).toMatchObject([
    { seq: 0, type: 'step.started' },
    { seq: 1, type: 'command.finished', at: FACT.at, summary: 'npm test', data: { exitCode: 1, content } },
  ])
  expect(JSON.stringify(detail)).not.toContain(evidenceId)
})

it('takes evidence of a run from the person who has it, without secrets, and records nothing in the audit log', async () => {
  await api.db.update(projects).set({ settings: { evidenceCapture: 'extended', evidenceDays: 7 } })
  const run = await addRun()
  const command = { ...FACT, command: ['deploy', '--token', 'hunter2'].join(' '), content: 'PASSWORD=hunter2' }
  const response = await developer.call('POST', `${RUNS}/${run.id}/evidence`, batch(command))
  expect([response.statusCode, response.json()]).toEqual([200, { added: 1 }])
  expect(calls).toHaveLength(1)
  expect(calls[0]).toMatchObject({
    method: 'POST',
    path: `/runs/${run.id}/evidence`,
    body: {
      clientId: 'window-1234',
      keepDays: 7,
      events: [
        {
          id: FACT.id,
          at: FACT.at,
          type: 'command.finished',
          summary: 'deploy --token ***',
          content: { kind: 'output', text: 'PASSWORD=***', truncated: false },
        },
      ],
    },
  })
  expect(calls[0]!.headers['x-adlc-user-id']).toBe(developer.id)
  await vi.waitFor(() => expect(eventsOf(run.id)).toMatchObject([{ action: 'evidence_added' }]), 3_000)
  expect(await runActions()).toEqual([])
})

it('takes only facts from a project that never set anything', async () => {
  const run = await addRun()
  const path = `${RUNS}/${run.id}/evidence`
  const refused = await developer.call('POST', path, batch(FACT, { ...FACT, content: 'x' }))
  expect([refused.statusCode, code(refused)]).toEqual([409, 'capture_off'])
  expect(calls).toEqual([])
  expect((await developer.call('POST', path, batch(FACT))).statusCode).toBe(200)
  expect(calls[0]!.body.keepDays).toBe(30)
  expect((await developer.call('POST', path, batch({ ...FACT, headers: {} }))).statusCode).toBe(400)
})

const CHANGES = {
  clientId: 'window-1234',
  branch: 'main',
  baseSha: null,
  headSha: null,
  files: [{ path: 'a.ts', oldPath: null, status: 'added', additions: 1, deletions: 0, binary: false, excluded: false }],
  filesTruncated: false,
  additions: 1,
  deletions: 0,
  commits: [],
  patchTruncated: false,
}
const PATCH = 'diff --git a/a.ts b/a.ts\n@@ -0,0 +1 @@\n+one\n'

it('takes what a run changed, and the content only when the project captures it', async () => {
  const run = await addRun()
  const path = `${RUNS}/${run.id}/changes`
  const refused = await developer.call('POST', path, { ...CHANGES, patch: PATCH })
  expect([refused.statusCode, code(refused)]).toEqual([409, 'capture_off'])
  for (const who of [lead, other, viewer]) expect((await who.call('POST', path, CHANGES)).statusCode).toBe(403)
  expect(calls).toEqual([])
  expect((await developer.call('POST', path, CHANGES)).statusCode).toBe(204)
  expect(calls).toMatchObject([
    { method: 'PUT', path: `/runs/${run.id}/changes`, body: { ...CHANGES, patch: null, keepDays: 30 } },
  ])

  await api.db.update(projects).set({ settings: { evidenceCapture: 'extended' } })
  expect((await developer.call('POST', path, { ...CHANGES, patch: PATCH })).statusCode).toBe(204)
  expect(calls[1]!.body.patch).toBe(PATCH)
  expect(await runActions()).toEqual([])
})

it('shows the content of changes only to who may read output', async () => {
  const run = await addRun()
  const patchExpiresAt = new Date('2026-12-30T00:00:00.000Z')
  await api.db.insert(runChanges).values({ runId: run.id, patch: PATCH, patchExpiresAt })
  const seen = async (who: Person) => RunDetailSchema.parse((await who.call('GET', `${RUNS}/${run.id}`)).json()).changes
  expect(await seen(developer)).toMatchObject({ patch: PATCH, patchExpiresAt: patchExpiresAt.toISOString() })
  expect(await seen(viewer)).toMatchObject({ patch: null, patchExpiresAt: patchExpiresAt.toISOString() })
})

it('takes no evidence from others, or from someone who lost access', async () => {
  const run = await addRun()
  const send = (who: Person) => who.call('POST', `${RUNS}/${run.id}/evidence`, batch(FACT))
  for (const who of [lead, other, viewer]) expect((await send(who)).statusCode).toBe(403)
  expect((await send(outsider)).statusCode).toBe(404)
  await api.db.update(projectMembers).set({ role: 'viewer' }).where(eq(projectMembers.userId, developer.id))
  expect((await send(developer)).statusCode).toBe(403)
  await api.db.delete(projectMembers).where(eq(projectMembers.userId, developer.id))
  expect((await send(developer)).statusCode).toBe(404)
  expect(calls).toEqual([])
})

it('lets an owner delete the evidence of a run, and records who did it', async () => {
  const run = await addRun()
  const remove = (who: { call: Person['call'] }) => who.call('DELETE', `${RUNS}/${run.id}/evidence`)
  for (const who of [lead, developer, viewer]) expect((await remove(who)).statusCode).toBe(403)
  expect((await remove(outsider)).statusCode).toBe(404)
  expect(calls).toEqual([])

  const owner = await person('owner')
  expect((await remove(owner)).statusCode).toBe(204)
  expect(calls).toMatchObject([{ method: 'DELETE', path: `/runs/${run.id}/evidence` }])
  expect(await runActions()).toMatchObject([
    { action: 'run.evidence_deleted', targetType: 'run', targetId: run.id, actorId: owner.id },
  ])
  expect(eventsOf(run.id)).toMatchObject([{ type: 'run.changed', action: 'evidence_deleted' }])

  // Deleting it again changes nothing.
  answer = { status: 200, body: '{"deleted":false}' }
  expect((await remove(owner)).statusCode).toBe(204)
  expect(await runActions()).toHaveLength(1)
  answer = { status: 200, body: '{}' }
  expect((await remove(owner)).statusCode).toBe(502)
})
