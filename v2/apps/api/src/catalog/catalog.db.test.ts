import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  AgentDetailSchema,
  AgentListSchema,
  API_BASE_PATH,
  ApiErrorSchema,
  SkillListSchema,
  SkillSchema,
  WorkflowDetailSchema,
  WorkflowListSchema,
  type WorkflowSpec,
} from '@adlc/contracts'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { buildApp } from '../app.js'
import { createAccessToken } from '../auth/tokens.js'
import { WORKFLOW_TEMPLATES } from '../db/catalog.js'
import { agents, projectAgents, skills, workflows } from '../db/schema.js'

const TOKEN = 'test-orchestrator-token'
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
let orchestratorUrl: string
let calls: Call[]
/** What the fake orchestrator answers next. Unset, it does what the real one would. */
let answer: { status: number; body: string } | null
let projectId: string
type Person = Awaited<ReturnType<typeof person>>
let lead: Person
let developer: Person
let viewer: Person
let outsider: Person
/** One entry of each source, and one of another project. */
let ids: Record<'agent' | 'skill' | 'workflow', Record<'builtin' | 'platform' | 'repository' | 'foreign', string>>

/** Stands in for the orchestrator: it writes the catalog tables the way the catalog will. */
async function orchestrate({ method, path, body }: Call): Promise<object> {
  const [, , kind, id] = path.split('/')
  const { projectId, spec, ...fields } = body as Record<string, never>
  delete fields.version
  const table = kind === 'agents' ? agents : skills
  if (path.endsWith('/enabled')) {
    await api.db
      .insert(projectAgents)
      .values({ projectId: body.projectId as string, agentId: id!, enabled: body.enabled as boolean })
      .onConflictDoUpdate({
        target: [projectAgents.projectId, projectAgents.agentId],
        set: { enabled: body.enabled as boolean },
      })
    return {}
  }
  if (kind === 'workflows') {
    const described = spec ? { spec, name: (spec as WorkflowSpec).name } : {}
    if (method === 'POST') {
      const [made] = await api.db
        .insert(workflows)
        .values({ projectId, ...(described as { spec: WorkflowSpec; name: string }) })
        .returning()
      return { id: made!.id }
    }
    await api.db
      .update(workflows)
      .set({ ...fields, ...described, version: sql`${workflows.version} + 1` })
      .where(eq(workflows.id, id!))
    return {}
  }
  if (method === 'POST') {
    const [made] = await api.db
      .insert(table)
      .values({ ...(fields as unknown as typeof agents.$inferInsert), projectId, source: 'platform' })
      .returning()
    return { id: made!.id }
  }
  await api.db.update(table).set(fields).where(eq(table.id, id!))
  return {}
}

async function person(role: Parameters<typeof api.person>[0]) {
  const made = await api.person(role, projectId)
  const actor = { userId: made.id, orgId: made.caller.me.organization.id, authMethod: 'session' } as const
  const { token } = await createAccessToken(api.db, actor, { name: 'Catalog', expiresInDays: 30 })
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', path: string, payload?: object, on = app) =>
    on.inject({
      method,
      url: `${API_BASE_PATH}/projects/DEMO${path}`,
      headers: { authorization: `Bearer ${token}` },
      ...(payload ? { payload } : {}),
    })
  return { id: made.id, call }
}

const appWith = (orchestrator?: { url: string; timeoutMs?: number }) =>
  buildApp(
    { db: api.db, publicKeys: [], issuer: 'http://localhost:3000' },
    orchestrator ? { orchestrator: { ...orchestrator, token: TOKEN } } : {},
  )

beforeAll(async () => {
  api = await openTestApi()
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
  app = appWith({ url: orchestratorUrl })
})
afterAll(async () => {
  await app?.close()
  server?.closeAllConnections()
  server?.close()
  await api?.close()
})
beforeEach(async () => {
  await api.reset()
  // Built-in entries belong to no project, so removing the projects leaves them.
  await api.db.delete(agents)
  await api.db.delete(skills)
  await api.db.delete(workflows)
  calls = []
  answer = null
  projectId = (await api.addProject('DEMO')).id
  const foreignId = (await api.addProject('OTHER')).id
  lead = await person('lead')
  developer = await person('developer')
  viewer = await person('viewer')
  outsider = await person(null)

  const owners = {
    builtin: { slug: 'planner', source: 'builtin', projectId: null },
    platform: { slug: 'writer', source: 'platform', projectId },
    repository: { slug: 'planner', source: 'repository', projectId, branch: 'main', sourcePath: 'agents/planner.md' },
    foreign: { slug: 'secret', source: 'platform', projectId: foreignId },
  } as const
  ids = { agent: {}, skill: {}, workflow: {} } as typeof ids
  for (const [owner, values] of Object.entries(owners) as [keyof typeof owners, (typeof owners)['builtin']][]) {
    const entry = { ...values, name: owner, instructions: `Instructions of ${owner}.`, contentHash: 'hash' }
    const [agent] = await api.db
      .insert(agents)
      .values({ ...entry, stage: 'plan' })
      .returning()
    const [skill] = await api.db.insert(skills).values(entry).returning()
    ids.agent[owner] = agent!.id
    ids.skill[owner] = skill!.id
  }
  for (const [owner, id] of [
    ['builtin', null],
    ['platform', projectId],
    ['foreign', foreignId],
  ] as const) {
    const [workflow] = await api.db.insert(workflows).values({ projectId: id, name: owner, spec: SPEC }).returning()
    ids.workflow[owner] = workflow!.id
  }
  await api.db.insert(projectAgents).values({ projectId, agentId: ids.agent.builtin })
})

// The audit log cannot be emptied, so only the entries of this test's project count.
const entries = async () => (await api.audit()).filter((entry) => entry.projectId === projectId)
const code = (response: { json: () => unknown }) => ApiErrorSchema.parse(response.json()).error

const newSkill = { slug: 'release-notes', name: 'Release notes', instructions: 'Private instructions.' }
const newAgent = { ...newSkill, stage: 'release' }

/** Every change the catalog takes, on entries that may be changed. */
const changes = () =>
  [
    ['POST', '/agents', newAgent],
    ['PATCH', `/agents/${ids.agent.platform}`, { name: 'Changed' }],
    ['PUT', `/agents/${ids.agent.builtin}/enabled`, { enabled: false }],
    ['POST', '/skills', newSkill],
    ['PATCH', `/skills/${ids.skill.platform}`, { name: 'Changed' }],
    ['POST', '/workflows', { spec: SPEC }],
    ['PATCH', `/workflows/${ids.workflow.platform}`, { version: 1, isDefault: true }],
  ] as const

it('lists what the platform and the project define, with their sources, to every member', async () => {
  const response = await viewer.call('GET', '/agents')
  const listed = AgentListSchema.parse(response.json()).agents
  expect(listed.map((agent) => [agent.slug, agent.source, agent.enabled])).toEqual([
    ['planner', 'builtin', true],
    ['planner', 'repository', false],
    ['writer', 'platform', false],
  ])
  expect(response.body).not.toContain('Instructions of')
  expect(response.body).not.toContain('hash')

  const skillList = SkillListSchema.parse((await viewer.call('GET', '/skills')).json()).skills
  expect(skillList.map((skill) => skill.source)).toEqual(['builtin', 'repository', 'platform'])

  const workflowList = WorkflowListSchema.parse((await viewer.call('GET', '/workflows')).json()).workflows
  expect(workflowList.map((workflow) => [workflow.name, workflow.source])).toEqual([
    ['builtin', 'builtin'],
    ['platform', 'platform'],
  ])
})

it('shows one agent, skill or workflow with its instructions or spec', async () => {
  const agent = await viewer.call('GET', `/agents/${ids.agent.repository}`)
  expect(AgentDetailSchema.parse(agent.json())).toMatchObject({
    source: 'repository',
    branch: 'main',
    instructions: 'Instructions of repository.',
    enabled: false,
  })
  const skill = await viewer.call('GET', `/skills/${ids.skill.builtin}`)
  expect(SkillSchema.parse(skill.json()).instructions).toBe('Instructions of builtin.')
  const workflow = await viewer.call('GET', `/workflows/${ids.workflow.builtin}`)
  expect(WorkflowDetailSchema.parse(workflow.json())).toMatchObject({ source: 'builtin', spec: SPEC })
})

it('hides what belongs to another project, and ids that are none', async () => {
  for (const id of [ids.agent.foreign, 'not-a-uuid']) {
    expect((await lead.call('GET', `/agents/${id}`)).statusCode).toBe(404)
  }
  expect((await lead.call('GET', `/skills/${ids.skill.foreign}`)).statusCode).toBe(404)
  expect((await lead.call('GET', `/workflows/${ids.workflow.foreign}`)).statusCode).toBe(404)
  expect((await lead.call('PATCH', `/agents/${ids.agent.foreign}`, { name: 'Mine' })).statusCode).toBe(404)
  expect((await lead.call('PUT', `/agents/${ids.agent.foreign}/enabled`, { enabled: true })).statusCode).toBe(404)
  expect((await lead.call('PATCH', `/skills/${ids.skill.foreign}`, { name: 'Mine' })).statusCode).toBe(404)
  const taken = await lead.call('PATCH', `/workflows/${ids.workflow.foreign}`, { version: 1, isDefault: true })
  expect(taken.statusCode).toBe(404)
  expect(calls).toEqual([])
})

it('creates and edits agents and skills through the orchestrator, and records it', async () => {
  const made = await lead.call('POST', '/agents', newAgent)
  expect(made.statusCode).toBe(201)
  const agent = AgentDetailSchema.parse(made.json())
  expect(agent).toMatchObject({ source: 'platform', slug: 'release-notes', executionTarget: 'local' })
  expect(calls[0]).toMatchObject({
    method: 'POST',
    path: '/catalog/agents',
    headers: { 'x-adlc-internal-token': TOKEN, 'x-adlc-user-id': lead.id },
    body: { projectId, ...newAgent, tools: [], model: null },
  })

  const edited = await lead.call('PATCH', `/agents/${agent.id}`, { tools: ['read_files'] })
  expect(edited.json()).toMatchObject({ tools: ['read_files'] })
  expect(calls[1]).toMatchObject({ method: 'PATCH', path: `/catalog/agents/${agent.id}` })
  expect(calls[1]!.body).toEqual({ projectId, tools: ['read_files'] })

  const skillMade = await lead.call('POST', '/skills', newSkill)
  expect(skillMade.statusCode).toBe(201)
  const skill = SkillSchema.parse(skillMade.json())
  const skillEdited = await lead.call('PATCH', `/skills/${skill.id}`, { description: 'For releases.' })
  expect(skillEdited.json()).toMatchObject({ description: 'For releases.' })

  const recorded = await entries()
  expect(recorded.map((entry) => [entry.action, entry.targetType, entry.targetId])).toEqual([
    ['agent.created', 'agent', agent.id],
    ['agent.updated', 'agent', agent.id],
    ['skill.created', 'skill', skill.id],
    ['skill.updated', 'skill', skill.id],
  ])
  expect(recorded[1]!.after).toMatchObject({ slug: 'release-notes', fields: ['tools'] })
  expect(JSON.stringify(recorded.map((entry) => entry.after))).not.toContain('Private instructions')
})

it('enables and disables any visible agent for this project only', async () => {
  const on = await lead.call('PUT', `/agents/${ids.agent.repository}/enabled`, { enabled: true })
  expect(on.json()).toMatchObject({ enabled: true })
  const off = await lead.call('PUT', `/agents/${ids.agent.builtin}/enabled`, { enabled: false })
  expect(off.json()).toMatchObject({ enabled: false })
  expect(calls[0]).toMatchObject({ method: 'PUT', path: `/catalog/agents/${ids.agent.repository}/enabled` })
  expect(calls[0]!.body).toEqual({ projectId, enabled: true })

  const rows = await api.db
    .select()
    .from(projectAgents)
    .where(and(eq(projectAgents.agentId, ids.agent.builtin), eq(projectAgents.projectId, projectId)))
  expect(rows[0]!.enabled).toBe(false)
  expect(await entries()).toMatchObject([
    { action: 'agent.enabled', before: { enabled: false }, after: { enabled: true } },
    { action: 'agent.disabled', before: { enabled: true }, after: { enabled: false } },
  ])
})

it('creates and edits workflows, and makes one the default', async () => {
  const made = await lead.call('POST', '/workflows', { spec: SPEC })
  expect(made.statusCode).toBe(201)
  const workflow = WorkflowDetailSchema.parse(made.json())
  expect(workflow).toMatchObject({ source: 'platform', name: SPEC.name, version: 1, isDefault: false })
  expect(calls[0]!.body).toEqual({ projectId, spec: SPEC })

  const edited = await lead.call('PATCH', `/workflows/${workflow.id}`, { version: 1, isDefault: true })
  expect(edited.json()).toMatchObject({ isDefault: true, version: 2 })
  expect(calls[1]!.body).toEqual({ projectId, version: 1, isDefault: true })
  expect(await entries()).toMatchObject([
    { action: 'workflow.created', targetType: 'workflow', targetId: workflow.id },
    { action: 'workflow.updated', after: { fields: ['isDefault'] } },
  ])
})

it('edits only what was created in the platform', async () => {
  for (const source of ['builtin', 'repository'] as const) {
    expect((await lead.call('PATCH', `/agents/${ids.agent[source]}`, { name: 'Mine' })).statusCode).toBe(403)
    expect((await lead.call('PATCH', `/skills/${ids.skill[source]}`, { name: 'Mine' })).statusCode).toBe(403)
  }
  const template = await lead.call('PATCH', `/workflows/${ids.workflow.builtin}`, { version: 1, isDefault: true })
  expect(template.statusCode).toBe(403)
  expect(calls).toEqual([])
})

it('lets only those who may configure change the catalog', async () => {
  for (const [method, path, body] of changes()) {
    for (const who of [developer, viewer]) {
      expect((await who.call(method, path, body)).statusCode).toBe(403)
    }
    expect((await outsider.call(method, path, body)).statusCode).toBe(404)
    const anonymous = await app.inject({ method, url: `${API_BASE_PATH}/projects/DEMO${path}`, payload: body })
    expect(anonymous.statusCode).toBe(401)
  }
  expect((await outsider.call('GET', '/agents')).statusCode).toBe(404)
  expect(calls).toEqual([])
  expect(await entries()).toEqual([])
})

it('refuses a body that breaks the contract', async () => {
  for (const [method, path] of changes()) {
    const response = await lead.call(method, path, { unknown: true })
    expect(response.statusCode).toBe(400)
    expect(code(response)).toBe('invalid_request')
  }
  expect(calls).toEqual([])
})

it('passes a refusal of the orchestrator on, and records nothing', async () => {
  const refusal = { error: 'version_conflict', message: 'This changed since you loaded it.', details: { version: 3 } }
  answer = { status: 409, body: JSON.stringify(refusal) }
  for (const [method, path, body] of changes()) {
    const response = await lead.call(method, path, body)
    expect([response.statusCode, response.json()]).toEqual([409, refusal])
  }
  expect(await entries()).toEqual([])
})

it('answers 502 when the orchestrator gives no usable answer', async () => {
  for (const unusable of [
    { status: 401, body: JSON.stringify({ error: 'unauthorized', message: 'Wrong token.' }) },
    { status: 500, body: 'broken' },
    { status: 200, body: '{}' },
  ]) {
    answer = unusable
    const response = await lead.call('POST', '/agents', newAgent)
    expect([response.statusCode, code(response)]).toEqual([502, 'bad_gateway'])
  }
  expect(await entries()).toEqual([])
})

it('answers 503 when the orchestrator is slow, unreachable or not set up', async () => {
  answer = { status: 0, body: '' }
  const apps = [appWith({ url: orchestratorUrl, timeoutMs: 100 }), appWith({ url: 'http://127.0.0.1:1' }), appWith()]
  for (const without of apps) {
    for (const [method, path, body] of changes()) {
      const response = await lead.call(method, path, body, without)
      expect([response.statusCode, code(response)]).toEqual([503, 'orchestrator_unavailable'])
    }
    await without.close()
  }
  expect(await entries()).toEqual([])
})
