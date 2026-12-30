import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  ApiErrorSchema,
  BenchmarkDetailSchema,
  BenchmarkListSchema,
  BenchmarkTaskListSchema,
  BenchmarkTaskSchema,
  StartedBenchmarkTrySchema,
  type RunStatus,
} from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { WORKFLOW_TEMPLATES } from '../db/catalog.js'
import {
  agents,
  benchmarks,
  benchmarkTries,
  policyResults,
  projectAgents,
  projects,
  runs,
  stepAssignments,
  workflows,
} from '../db/schema.js'

const QUALITY = '/projects/DEMO/quality'
const TASKS = `${QUALITY}/tasks`
const LIST = `${QUALITY}/benchmarks`
const NOBODY = '00000000-0000-4000-8000-000000000000'
const WINDOW = { clientId: 'window-1234' }
const SPEC = WORKFLOW_TEMPLATES[0]!
const TASK = {
  title: 'Limit sign-in',
  text: 'Lock an account after five wrong passwords.',
  startCommit: 'a'.repeat(40),
  solutionCommit: 'b'.repeat(40),
  testFiles: ['login.test.ts'],
  prepare: ['npm ci'],
  commands: ['npm test'],
  check: { startFailed: true, solutionPassed: true },
}

let api: Awaited<ReturnType<typeof openTestApi>>
let server: Server
/** What the orchestrator was asked for. */
let asked: { path: string; body: Record<string, unknown> }[]
let isDown: boolean
type Person = Awaited<ReturnType<typeof api.person>>
let lead: Person
let developer: Person
let projectId: string
let workflowId: string

beforeAll(async () => {
  server = createServer((request, response) => {
    let text = ''
    request.on('data', (chunk) => (text += chunk))
    request.on('end', async () => {
      const body = JSON.parse(text) as Record<string, string>
      asked.push({ path: request.url!, body })
      if (isDown) {
        const error = { error: 'missing_harnesses', message: 'No window.' }
        return response.writeHead(409, { 'content-type': 'application/json' }).end(JSON.stringify(error))
      }
      let runId = request.url!.split('/')[2]
      if (request.url === '/runs') {
        const userId = request.headers['x-adlc-user-id'] as string
        runId = await addRun({ ...body, purpose: 'benchmark', userId, status: 'requested' })
      } else await end(runId!, 'cancelled')
      return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ runId }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  api = await openTestApi({ orchestrator: { url, token: 'test-orchestrator-token' } })
})
afterAll(async () => {
  server?.closeAllConnections()
  server?.close()
  await api?.close()
})
beforeEach(async () => {
  await api.reset()
  asked = []
  isDown = false
  projectId = (await api.addProject('DEMO')).id
  lead = await api.person('lead', projectId)
  developer = await api.person('developer', projectId)
  const [workflow] = await api.db.insert(workflows).values({ projectId, name: 'Delivery', spec: SPEC }).returning()
  workflowId = workflow!.id
})

async function addRun(values: Partial<typeof runs.$inferInsert>): Promise<string> {
  const [run] = await api.db
    .insert(runs)
    .values({
      projectId,
      workflowName: 'Delivery',
      specSnapshot: SPEC,
      driver: 'orchestrator',
      origin: 'web',
      userId: lead.id,
      ...values,
    } as typeof runs.$inferInsert)
    .returning()
  return run!.id
}
const end = (runId: string, status: RunStatus, error: string | null = null) =>
  api.db.update(runs).set({ status, error, finishedAt: new Date() }).where(eq(runs.id, runId))

const code = (response: { json: () => unknown }) => ApiErrorSchema.parse(response.json()).error
const addTask = async (values: object = {}) =>
  BenchmarkTaskSchema.parse((await lead.call('POST', TASKS, { ...TASK, ...values })).json())
const setup = (label: string, values: object = {}) => ({ label, harness: 'claude-code', workflowId, ...values })
const create = (values: object) => lead.call('POST', LIST, { name: 'Which one', setups: [setup('A')], ...values })
const detail = async (id: string) => BenchmarkDetailSchema.parse((await lead.call('GET', `${LIST}/${id}`)).json())
/** A benchmark at work: one task, one setup. */
async function running(values: object = {}) {
  const task = await addTask()
  const made = BenchmarkDetailSchema.parse((await create({ taskIds: [task.id], tries: 2, ...values })).json())
  await lead.call('POST', `${LIST}/${made.benchmark.id}/start`)
  const of = (at: number) => `${LIST}/${made.benchmark.id}/tries/${made.tries[at]!.id}`
  const startOf = async (at: number) => {
    const response = await lead.call('POST', `${of(at)}/start`, WINDOW)
    return StartedBenchmarkTrySchema.parse(response.json())
  }
  return { task, id: made.benchmark.id, tries: made.tries, of, startOf }
}

it('is only for those who lead the project', async () => {
  const { id, of } = await running()
  const viewer = await api.person('viewer', projectId)
  const outsider = await api.person(null)
  const task = (await addTask()).id
  const calls: ['GET' | 'POST' | 'PUT', string, object?][] = [
    ['GET', TASKS],
    ['POST', TASKS, TASK],
    ['PUT', `${TASKS}/${task}`, { ...TASK, version: 1 }],
    ['POST', `${TASKS}/${task}/archive`, { archived: true }],
    ['GET', LIST],
    ['POST', LIST, { name: 'X', taskIds: [task], setups: [setup('A')] }],
    ['GET', `${LIST}/${id}`],
    ['POST', `${LIST}/${id}/start`],
    ['POST', `${LIST}/${id}/stop`],
    ['POST', `${of(0)}/start`, WINDOW],
    ['POST', `${of(0)}/finish`, {}],
    ['POST', `${of(0)}/skip`],
    ['POST', `${of(0)}/again`],
  ]
  for (const [method, path, body] of calls) {
    for (const [person, status] of [
      [developer, 403],
      [viewer, 403],
      [outsider, 404],
    ] as const) {
      expect((await person.call(method, path, body)).statusCode, `${method} ${path}`).toBe(status)
    }
  }
  expect(asked).toEqual([])
  for (const path of [`${LIST}/${NOBODY}`, `${LIST}/x`]) expect((await lead.call('GET', path)).statusCode).toBe(404)
  expect((await lead.call('POST', `${LIST}/${id}/tries/${NOBODY}/skip`)).statusCode).toBe(404)
})

it('keeps tasks with a version, and what nobody offers any more', async () => {
  const first = await addTask()
  expect(first).toMatchObject({ version: 1, archivedAt: null, prepare: ['npm ci'] })
  const unchecked = await lead.call('POST', TASKS, { ...TASK, check: { startFailed: false, solutionPassed: true } })
  expect(code(unchecked)).toBe('invalid_request')

  const change = { ...TASK, title: 'Limit sign-ins', version: 1 }
  const changed = BenchmarkTaskSchema.parse((await lead.call('PUT', `${TASKS}/${first.id}`, change)).json())
  expect(changed).toMatchObject({ title: 'Limit sign-ins', version: 2 })
  expect(code(await lead.call('PUT', `${TASKS}/${first.id}`, change))).toBe('version_conflict')

  const second = await addTask({ title: 'Other' })
  await lead.call('POST', `${TASKS}/${second.id}/archive`, { archived: true })
  const { tasks } = BenchmarkTaskListSchema.parse((await lead.call('GET', TASKS)).json())
  expect(tasks.map(({ title, archivedAt }) => [title, archivedAt !== null])).toEqual([
    ['Limit sign-ins', false],
    ['Other', true],
  ])
  expect((await create({ taskIds: [second.id] })).statusCode).toBe(404)
  const entries = (await api.audit()).filter((entry) => entry.projectId === projectId)
  expect(entries.map(({ action }) => action)).toEqual([
    'benchmark.task.added',
    'benchmark.task.updated',
    'benchmark.task.added',
    'benchmark.task.updated',
  ])
  expect(JSON.stringify(entries)).not.toContain('wrong passwords')
})

it('refuses setups that cannot work', async () => {
  const taskIds = [(await addTask()).id]
  const pinned = {
    ...SPEC,
    nodes: SPEC.nodes.map((node) =>
      node.kind === 'agent' ? { ...node, data: { ...node.data, harness: 'codex' as const } } : node,
    ),
  }
  const [other] = await api.db.insert(workflows).values({ projectId, name: 'Codex', spec: pinned }).returning()
  expect(code(await create({ taskIds, setups: [setup('A', { workflowId: other!.id })] }))).toBe('harness_unused')
  expect(code(await create({ taskIds, setups: [setup('A', { workflowId: NOBODY })] }))).toBe('not_found')

  const elsewhere = await api.addProject('ELSE')
  const [hidden] = await api.db
    .insert(workflows)
    .values({ projectId: elsewhere.id, name: 'Hidden', spec: SPEC })
    .returning()
  expect(code(await create({ taskIds, setups: [setup('A', { workflowId: hidden!.id })] }))).toBe('not_found')

  await api.db
    .update(projects)
    .set({ settings: { allowedHarnesses: ['copilot'] } })
    .where(eq(projects.id, projectId))
  expect(code(await create({ taskIds }))).toBe('harness_not_allowed')
})

it('goes through its tries one by one, and ends with the last one', async () => {
  const { id, tries, of, startOf, task } = await running()
  expect(tries.map(({ number, status }) => [number, status])).toEqual([
    [1, 'waiting'],
    [2, 'waiting'],
  ])

  const first = await startOf(0)
  expect(first.run).toMatchObject({ purpose: 'benchmark', status: 'requested' })
  expect(asked.at(-1)!.body).toMatchObject({
    purpose: 'benchmark',
    clientId: WINDOW.clientId,
    workflowId,
    harness: 'claude-code',
    storyId: null,
    prompt: `${TASK.title}\n\n${TASK.text}`,
  })
  expect(code(await lead.call('POST', `${of(1)}/start`, WINDOW))).toBe('try_running')
  expect(code(await lead.call('POST', `${of(0)}/finish`, {}))).toBe('run_active')

  const from = Date.now() - 60_000
  await api.db.insert(stepAssignments).values(
    [0, 1].map((at) => ({
      runId: first.run.id,
      stepId: `work-${at}`,
      phase: 'execute' as const,
      harness: 'claude-code',
      nodeId: 'work',
      payload: {},
      status: 'submitted' as const,
      deliveredAt: new Date(from + at * 30_000),
      submittedAt: new Date(from + at * 30_000 + 10_000),
    })),
  )
  await end(first.run.id, 'completed')
  expect(code(await lead.call('POST', `${of(0)}/finish`, {}))).toBe('checks_missing')
  const passed = { checks: { outcome: 'passed', reason: null } }
  const after = BenchmarkDetailSchema.parse((await lead.call('POST', `${of(0)}/finish`, passed)).json())
  // The time between the two steps is not work.
  expect(after.tries[0]).toMatchObject({ status: 'solved', workingMs: 20_000, judge: null })
  expect(after.benchmark.status).toBe('running')

  // Saying it again changes nothing.
  const failed = { checks: { outcome: 'failed', reason: 'No' } }
  expect((await lead.call('POST', `${of(0)}/finish`, failed)).statusCode).toBe(200)
  expect((await detail(id)).tries[0]!.status).toBe('solved')

  const second = await startOf(1)
  await end(second.run.id, 'failed', '"Build" was stopped by a rule.')
  const rule = { id: 'secrets', kind: 'secrets', effect: 'block' }
  await api.db.insert(policyResults).values({
    runId: second.run.id,
    stepId: 'work-1',
    ruleId: 'secrets',
    layer: 'org',
    rule,
    version: 1,
    outcome: 'found',
    how: 'detected',
  } as never)
  const last = BenchmarkDetailSchema.parse((await lead.call('POST', `${of(1)}/finish`, {})).json())
  expect(last.tries[1]).toMatchObject({ status: 'stopped_by_rule', reason: '"Build" was stopped by a rule.' })
  expect(last.benchmark).toMatchObject({ status: 'finished' })
  expect(last.results.cells).toMatchObject([{ taskId: task.id, solved: 1, counted: 2, stoppedByRule: 1 }])
  expect(code(await lead.call('POST', `${LIST}/${id}/start`))).toBe('benchmark_finished')

  const { benchmarks: list } = BenchmarkListSchema.parse((await lead.call('GET', LIST)).json())
  expect(list).toMatchObject([{ id, taskCount: 1, setups: ['A'], tryCount: 2, doneCount: 2, status: 'finished' }])
  const said = api.events.flatMap(({ event }) => (event.type === 'benchmark.changed' ? [event.action] : []))
  expect(said).toEqual(['created', 'started', 'try_started', 'try_finished', 'try_started', 'try_finished'])
  // A try has no story, and no run list shows it.
  expect((await developer.call('GET', '/projects/DEMO/runs')).json()).toMatchObject({ runs: [] })
  expect(
    (await lead.call('POST', `/projects/DEMO/runs/${second.run.id}/retry`, { stepId: 'work-1' })).json(),
  ).toMatchObject({ error: 'benchmark_run' })
})

it('can be stopped, continued, and leave tries out', async () => {
  const { id, of, startOf } = await running()
  const first = await startOf(0)
  await lead.call('POST', `${LIST}/${id}/stop`)
  expect(code(await lead.call('POST', `${of(1)}/start`, WINDOW))).toBe('benchmark_not_running')
  // The try that was at work comes to its end.
  await end(first.run.id, 'cancelled')
  await lead.call('POST', `${of(0)}/finish`, {})
  expect(await detail(id)).toMatchObject({
    benchmark: { status: 'stopped' },
    tries: [{ status: 'broken' }, { status: 'waiting' }],
  })

  await lead.call('POST', `${LIST}/${id}/start`)
  const second = await startOf(1)
  const skipped = BenchmarkDetailSchema.parse((await lead.call('POST', `${of(1)}/skip`)).json())
  expect(skipped).toMatchObject({ benchmark: { status: 'finished' }, tries: [{}, { status: 'skipped' }] })
  expect(asked.at(-1)!.path).toBe(`/runs/${second.run.id}/cancel`)
  expect(code(await lead.call('POST', `${of(1)}/skip`))).toBe('try_over')
})

it('does a try again that does not count, and no other', async () => {
  const { id, tries, of, startOf } = await running()
  expect(code(await lead.call('POST', `${of(0)}/again`))).toBe('try_counts')
  const first = await startOf(0)
  await end(first.run.id, 'cancelled')
  await lead.call('POST', `${of(0)}/finish`, {})
  await lead.call('POST', `${of(1)}/skip`)
  expect(await detail(id)).toMatchObject({ benchmark: { status: 'finished' } })

  const again = BenchmarkDetailSchema.parse((await lead.call('POST', `${of(0)}/again`)).json())
  expect(again).toMatchObject({
    benchmark: { status: 'stopped', finishedAt: null },
    tries: [
      { number: tries[0]!.number, status: 'waiting', runId: null, reason: null, startedAt: null, finishedAt: null },
      { status: 'skipped' },
    ],
  })
  // The window of the old one must not take the new one for its own.
  expect(again.tries[0]!.id).not.toBe(tries[0]!.id)
  expect((await lead.call('POST', `${of(0)}/again`)).statusCode).toBe(404)

  await lead.call('POST', `${LIST}/${id}/start`)
  const started = await lead.call('POST', `${LIST}/${id}/tries/${again.tries[0]!.id}/start`, WINDOW)
  expect(started.statusCode).toBe(200)
})

it('gives a try back when its run could not start, or when nobody heard of it again', async () => {
  const { id, tries, of, startOf } = await running()
  isDown = true
  expect(code(await lead.call('POST', `${of(0)}/start`, WINDOW))).toBe('missing_harnesses')
  expect((await detail(id)).tries[0]).toMatchObject({ status: 'waiting', startedAt: null })
  isDown = false

  const lost = (minutes: number) =>
    api.db
      .update(benchmarkTries)
      .set({ status: 'running', startedAt: new Date(Date.now() - minutes * 60_000) })
      .where(eq(benchmarkTries.id, tries[0]!.id))
  await lost(1)
  expect(code(await lead.call('POST', `${of(0)}/start`, WINDOW))).toBe('try_running')
  await lost(3)
  expect((await startOf(0)).try.status).toBe('running')
})

it('does not go on with a setup that changed, and says what did', async () => {
  const { id, of, task } = await running()
  const agentSlug = SPEC.nodes.flatMap((node) => (node.kind === 'agent' ? (node.data.agentSlug ?? []) : []))[0]!
  const [agent] = await api.db
    .insert(agents)
    .values({ slug: agentSlug, source: 'platform', projectId, name: 'Own', stage: 'design', instructions: 'New' })
    .returning()
  await api.db.insert(projectAgents).values({ projectId, agentId: agent!.id })
  const refused = await lead.call('POST', `${of(0)}/start`, WINDOW)
  expect(code(refused)).toBe('setup_changed')
  expect(ApiErrorSchema.parse(refused.json()).message).toContain('The instructions of its agents were changed')
  expect((await detail(id)).changes).toMatchObject([{ kind: 'agents_changed', name: 'A' }])

  await api.db.update(workflows).set({ version: 2 }).where(eq(workflows.id, workflowId))
  await lead.call('PUT', `${TASKS}/${task.id}`, { ...TASK, version: 1 })
  expect((await detail(id)).changes.map(({ kind }) => kind)).toEqual(['task_changed', 'workflow_changed'])
  await api.db.delete(workflows).where(eq(workflows.id, workflowId))
  expect((await detail(id)).changes.map(({ kind }) => kind)).toEqual(['task_changed', 'workflow_deleted'])
  // It keeps the task as it was.
  expect((await detail(id)).benchmark.tasks).toMatchObject([{ id: task.id, version: 1 }])
  expect(asked).toEqual([])
})

it('never shows the benchmarks of another project', async () => {
  const { id } = await running()
  const other = await api.addProject('ELSE')
  await api.join(other.id, lead.id, 'lead')
  expect((await lead.call('GET', `/projects/ELSE/quality/benchmarks/${id}`)).statusCode).toBe(404)
  expect(await api.db.$count(benchmarks)).toBe(1)
})
