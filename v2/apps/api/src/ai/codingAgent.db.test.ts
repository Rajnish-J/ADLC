// The gateway of the coding agent, and the agent of the extension working through it with the fake provider.
import type { AddressInfo } from 'node:net'
import { AskAgentModelInputSchema, type AgentModelEvent, type AgentServers, type ProjectRole } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { openTestApi } from '../../../../tests/apiProject.js'
import { Conversation } from '../../../extension/src/agent/conversation.js'
import { runAgent } from '../../../extension/src/agent/loop.js'
import { defineTool } from '../../../extension/src/agent/tool.js'
import { PlatformClient } from '../../../extension/src/platform/client.js'
import { createAccessToken } from '../auth/tokens.js'
import { mcpServers, organizations, projects } from '../db/schema.js'
import { startFakeMcp } from '../mcp/fakeMcpServer.js'
import { CredentialCipher } from '../repos/cipher.js'
import { sendJson, sendStream, startFakeProvider } from './fakeProvider.js'

type Api = Awaited<ReturnType<typeof openTestApi>>

const KEY = 'made-up-provider-key'
const ROUTE = '/projects/DEMO/coding-agent/answers'
let api: Api
let provider: Awaited<ReturnType<typeof startFakeProvider>>
let mcp: Awaited<ReturnType<typeof startFakeMcp>>
let url: string
let projectId: string

beforeAll(async () => {
  ;[provider, mcp] = await Promise.all([startFakeProvider(), startFakeMcp()])
  const ai = { baseUrl: provider.url, apiKey: KEY, chatModel: 'm', embeddingModel: 'e', contextWindow: 50_000 }
  const cipher = new CredentialCipher(Buffer.alloc(32, 7).toString('base64'))
  api = await openTestApi({ ai, cipher, allowPrivateMcp: true })
  await api.app.listen({ port: 0, host: '127.0.0.1' })
  url = `http://127.0.0.1:${(api.app.server.address() as AddressInfo).port}`
})
afterAll(async () => {
  await Promise.all([api?.close(), provider?.close(), mcp?.close()])
})

/** What the provider writes for each request, in the format of the provider. */
let answers: string[][]
const chunk = (delta: object, more: object = {}) => `data: ${JSON.stringify({ choices: [{ delta, ...more }] })}\n\n`
const end = (reason: string) => [
  chunk({}, { finish_reason: reason }),
  `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 40, completion_tokens: 2 } })}\n\n`,
  'data: [DONE]\n\n',
]
const asked = () => provider.requests.filter(({ path }) => path.endsWith('/chat/completions'))

beforeEach(async () => {
  await api.reset()
  projectId = (await api.addProject('DEMO')).id
  await allow(true)
  answers = []
  provider.requests.length = 0
  provider.answer(async ({ path }, response) => {
    if (path.endsWith('/models')) return sendJson(response, 200, { data: [{ id: 'm' }, { id: 'n' }, { id: 'e' }] })
    await sendStream(response, answers.shift() ?? [chunk({ content: 'Hi' }), ...end('stop')])
  })
})
const allow = (codeToAi: boolean) =>
  api.db
    .update(projects)
    .set({ settings: { codeToAi, evidenceToAi: true } })
    .where(eq(projects.id, projectId))
const developer = (role: ProjectRole = 'developer') => api.person(role, projectId)

const input = (change: object = {}) => ({
  model: null,
  system: 'Work.',
  messages: [{ role: 'user', content: 'Go' }],
  tools: [],
  ...change,
})
const eventsIn = (body: string): AgentModelEvent[] =>
  body
    .split('\n\n')
    .flatMap((part) => (part.startsWith('data: ') ? [JSON.parse(part.slice(6)) as AgentModelEvent] : []))

describe('who may use it', () => {
  it('needs a role that may edit code', async () => {
    const outsider = await api.person(null)
    expect((await outsider.call('POST', ROUTE, input())).statusCode).toBe(404)
    expect((await (await developer('viewer')).call('POST', ROUTE, input())).statusCode).toBe(403)
    for (const role of ['developer', 'lead', 'owner'] as const) {
      expect((await (await developer(role)).call('POST', ROUTE, input())).statusCode).toBe(200)
    }
  })

  it('needs the yes of the project, for each request', async () => {
    const { call } = await developer()
    expect((await call('POST', ROUTE, input())).statusCode).toBe(200)
    await allow(false)
    const response = await call('POST', ROUTE, input())
    expect([response.statusCode, response.json<{ error: string }>().error]).toEqual([403, 'code_not_allowed'])
    expect(asked()).toHaveLength(1)
  })

  it('lets only owners give that yes, and keeps it in the audit log', async () => {
    const change = { settings: { codeToAi: false } }
    for (const role of ['lead', 'developer'] as const) {
      expect((await (await developer(role)).call('PATCH', '/projects/DEMO', change)).statusCode).toBe(403)
    }
    expect((await (await developer('owner')).call('PATCH', '/projects/DEMO', change)).statusCode).toBe(200)
    const last = (await api.audit()).at(-1)!
    expect([last.action, last.after]).toEqual([
      'project.updated',
      expect.objectContaining({ settingsKeys: ['codeToAi'], codeToAi: false }),
    ])
  })
})

describe('the models', () => {
  it('are only those of the catalog', async () => {
    const { call } = await developer()
    expect((await call('POST', ROUTE, input({ model: 'n' }))).statusCode).toBe(200)
    expect(asked()[0]!.body!.model).toBe('n')
    const gone = `${crypto.randomUUID()}/n`
    for (const model of ['other', 'e', gone]) {
      const response = await call('POST', ROUTE, input({ model }))
      expect([response.statusCode, response.json<{ error: string }>().error]).toEqual([409, 'model_unavailable'])
    }
    expect(asked()).toHaveLength(1)
  })

  it('never give away the key or the address of their provider', async () => {
    const { call } = await developer()
    const address = new URL(provider.url).host
    provider.answer(({ path }, response) => {
      if (path.endsWith('/models')) return sendJson(response, 200, { data: [{ id: 'm' }] })
      sendJson(response, 401, { error: `The key ${KEY} is not valid at ${address}. You said: Go` })
    })
    const { body } = await call('POST', ROUTE, input())
    expect(eventsIn(body)).toEqual([{ type: 'error', error: 'ai_rejected', message: expect.any(String) }])
    for (const secret of [KEY, address, 'You said']) expect(body).not.toContain(secret)
  })
})

it('names the tool of a refused call only when it was offered', async () => {
  const { call } = await developer()
  const tool = { name: 'read', description: 'Reads.', parameters: { type: 'object' } }
  for (const [name, known] of [
    ['read', true],
    ['made_up', false],
  ] as const) {
    provider.answer((_request, response) =>
      sendJson(response, 400, { error: { code: 'tool_use_failed', message: `for tool ${name} did not match schema` } }),
    )
    const [event] = eventsIn((await call('POST', ROUTE, input({ tools: [tool] }))).body)
    expect(event).toEqual({
      type: 'error',
      error: 'tool_call_refused',
      message: expect.any(String),
      ...(known ? { tool: 'read' } : {}),
    })
  }
})

describe('the agent of the extension', () => {
  const look = defineTool({
    name: 'look',
    description: 'Looks at a file.',
    input: z.object({ path: z.string() }),
    changes: false,
    prepare: async ({ path }) => ({ label: path, run: async () => `text of ${path}` }),
  })

  async function agent(signal: AbortSignal) {
    const { caller } = await developer()
    const actor = { userId: caller.me.user.id, orgId: caller.me.organization.id, authMethod: 'session' } as const
    const { token } = await createAccessToken(api.db, actor, { name: 'Window', expiresInDays: 30 })
    const client = new PlatformClient(url, token)
    const { defaultModel, contextWindow } = await client.models()
    const conversation = new Conversation()
    conversation.say('Look at a.ts')
    const events: unknown[] = []
    const run = () =>
      runAgent({
        conversation,
        system: 'Work.',
        tools: [look],
        model: defaultModel,
        contextWindow,
        ask: (request, stop) => client.askModel('DEMO', AskAgentModelInputSchema.parse(request), stop),
        approve: async () => ({ yes: true }),
        on: (event) => void events.push(event),
        signal,
      })
    return { run, events, conversation }
  }

  it('works until it is done, and knows the tokens and the model of each request', async () => {
    const call = { index: 0, id: 'c1', function: { name: 'look', arguments: '{"path":"a.ts"}' } }
    answers = [
      [chunk({ tool_calls: [call] }), ...end('tool_calls')],
      [chunk({ content: 'Seen.' }), ...end('stop')],
    ]
    const { run, events } = await agent(new AbortController().signal)
    expect(await run()).toEqual({ status: 'done', text: 'Seen.' })
    expect(events).toContainEqual({
      type: 'request',
      model: 'm',
      usage: { promptTokens: 40, completionTokens: 2 },
      ms: expect.any(Number),
    })
    expect(asked()[1]!.body!.messages).toEqual([
      { role: 'system', content: 'Work.' },
      { role: 'user', content: 'Look at a.ts' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'look', arguments: '{"path":"a.ts"}' } }],
      },
      { role: 'tool', content: 'text of a.ts', tool_call_id: 'c1' },
    ])
  })

  it('ends the request to the provider when the person stops', async () => {
    const stop = new AbortController()
    const closed = new Promise<void>((resolve) => {
      provider.answer(({ path }, response) => {
        if (path.endsWith('/models')) return sendJson(response, 200, { data: [{ id: 'm' }] })
        response.on('close', resolve)
        response.writeHead(200, { 'content-type': 'text/event-stream' }).write(chunk({ content: 'I' }))
        setTimeout(() => stop.abort(), 50)
      })
    })
    const { run, conversation } = await agent(stop.signal)
    expect(await run()).toEqual({ status: 'stopped' })
    await closed
    expect(conversation.messages).toHaveLength(1)
  })

  it('can go on after the provider broke off', async () => {
    answers = [[chunk({ content: 'I a' })]]
    const { run } = await agent(new AbortController().signal)
    expect(await run()).toMatchObject({ status: 'failed', code: 'ai_bad_response' })
    expect(await run()).toEqual({ status: 'done', text: 'Hi' })
  })
})

describe('the tools of remote MCP servers', () => {
  const TOOLS = '/projects/DEMO/coding-agent/tools'
  const CALL = `${TOOLS}/call`
  let id: string

  async function addServer(values: Partial<typeof mcpServers.$inferInsert> = {}): Promise<string> {
    const [organization] = await api.db.select().from(organizations)
    const foundTools = [
      { name: 'echo', title: 'Echo', description: 'Says it again.', readOnly: true },
      { name: 'write', title: null, description: 'Changes something.', readOnly: false },
    ]
    const common = { orgId: organization!.id, transport: 'http', url: mcp.url, foundTools } as const
    const row = { ...common, testedAt: new Date(), name: 'Notes', slug: 'notes', ...values }
    return (await api.db.insert(mcpServers).values(row).returning())[0]!.id
  }
  beforeEach(async () => {
    await api.db.delete(mcpServers)
    mcp.reset()
    id = await addServer()
  })

  it('are for those who may use the coding agent, in a project that allows it', async () => {
    const call = { server: id, tool: 'echo' }
    for (const [role, status] of [
      [null, 404],
      ['viewer', 403],
      ['developer', 200],
    ] as const) {
      const person = await api.person(role, projectId)
      expect((await person.call('GET', TOOLS)).statusCode, `${role}`).toBe(status)
      expect((await person.call('POST', CALL, call)).statusCode, `${role}`).toBe(status)
    }
    await allow(false)
    mcp.seen.length = 0
    const { call: send } = await developer()
    expect((await send('GET', TOOLS)).statusCode).toBe(403)
    expect((await send('POST', CALL, call)).json<{ error: string }>().error).toBe('code_not_allowed')
    expect(mcp.seen).toEqual([])
  })

  it('come with what they do, and say which only read', async () => {
    const other = await addServer({ name: 'Other', slug: 'other' })
    const { call } = await developer()
    const all = (await call('GET', TOOLS)).json<AgentServers>().servers
    expect(all.map(({ name }) => name).sort()).toEqual(['Notes', 'Other'])
    const { servers } = (await call('GET', `${TOOLS}?servers=${id}`)).json<AgentServers>()
    expect(servers).toMatchObject([{ id, name: 'Notes', problem: null }])
    expect(servers[0]!.tools).toMatchObject([
      {
        name: 'mcp__notes__echo',
        tool: 'echo',
        description: expect.stringContaining('Says it again.'),
        readOnly: true,
      },
      { name: 'mcp__notes__write', tool: 'write', readOnly: false },
    ])
    expect((await call('GET', `${TOOLS}?servers=notes`)).statusCode).toBe(400)
    await api.db.update(mcpServers).set({ enabled: false }).where(eq(mcpServers.id, other))
    expect((await call('GET', `${TOOLS}?servers=${other}`)).json()).toEqual({ servers: [] })
  })

  it('are called with the credentials of the platform, and a failure is an answer', async () => {
    const { call } = await developer()
    const say = (tool: string, args: object = {}) => call('POST', CALL, { server: id, tool, arguments: args })
    expect((await say('echo', { a: 1 })).json()).toEqual({ text: '{"a":1}', isError: false })
    mcp.tools[1]!.run = () => ({ content: [{ type: 'text', text: 'No.' }], isError: true })
    expect((await say('write')).json()).toEqual({ text: 'No.', isError: true })
    await mcp.forgetSessions()
    await api.db.update(mcpServers).set({ url: 'http://127.0.0.1:1/' }).where(eq(mcpServers.id, id))
    const away = await say('echo')
    expect([away.statusCode, away.json<{ isError: boolean }>().isError]).toEqual([200, true])
  })

  it('cannot be called when they are unknown or switched off', async () => {
    const { call } = await developer()
    const problem = async (input: object) => {
      const response = await call('POST', CALL, { server: id, tool: 'echo', ...input })
      return [response.statusCode, response.json<{ error: string }>().error]
    }
    expect(await problem({ tool: 'secret' })).toEqual([409, 'tool_unavailable'])
    expect(await problem({ server: crypto.randomUUID() })).toEqual([409, 'server_unavailable'])
    const local = await addServer({ name: 'Local', slug: 'local', transport: 'stdio', url: null, command: 'npx' })
    expect(await problem({ server: local })).toEqual([409, 'server_unavailable'])
    const admin = await (await api.person(null, projectId, 'org_admin')).signIn()
    expect((await admin('PATCH', '/tools', { group: id, tool: 'mcp__notes__echo', enabled: false })).statusCode).toBe(
      200,
    )
    expect(await problem({})).toEqual([409, 'tool_unavailable'])
    const { servers } = (await call('GET', TOOLS)).json<AgentServers>()
    expect(servers[0]!.tools.map(({ tool }) => tool)).toEqual(['write'])
    await api.db.update(mcpServers).set({ enabled: false }).where(eq(mcpServers.id, id))
    expect(await problem({ tool: 'write' })).toEqual([409, 'server_unavailable'])
    expect(mcp.count('tools/call')).toBe(0)
  })
})
