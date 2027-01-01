// The tools page over HTTP: who may look and switch, and that a switch counts in a chat that is open.
import { ChatOptionListSchema, ToolListSchema, type ToolSet } from '@adlc/contracts'
import { desc } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { sendStream, startFakeProvider } from '../ai/fakeProvider.js'
import { auditLog, disabledTools, mcpServers } from '../db/schema.js'
import { startFakeMcp } from '../mcp/fakeMcpServer.js'

type Api = Awaited<ReturnType<typeof openTestApi>>
type Call = Awaited<ReturnType<Api['person']>>['call']

let api: Api
let provider: Awaited<ReturnType<typeof startFakeProvider>>
let mcp: Awaited<ReturnType<typeof startFakeMcp>>
let admin: Call
let member: Call
let memberToken: Call
let projectId: string
let wanted: [name: string, args: object][]
/** Happens while the model answers. */
let meanwhile: () => Promise<unknown>

beforeAll(async () => {
  ;[provider, mcp] = await Promise.all([startFakeProvider(), startFakeMcp()])
  const ai = { baseUrl: provider.url, apiKey: 'key', chatModel: 'm', embeddingModel: null, contextWindow: null }
  api = await openTestApi({ ai, allowPrivateMcp: true })
})
afterAll(async () => {
  await Promise.all([api?.close(), provider?.close(), mcp?.close()])
})
beforeEach(async () => {
  await api.reset()
  await api.db.delete(mcpServers)
  await api.db.delete(disabledTools)
  mcp.reset()
  provider.requests.length = 0
  wanted = []
  meanwhile = async () => {}
  provider.answer(async (_request, response) => {
    const call = wanted.shift()
    await meanwhile()
    const tool_calls = call && [{ index: 0, id: 'c', function: { name: call[0], arguments: JSON.stringify(call[1]) } }]
    const choice = { index: 0, delta: call ? { tool_calls } : { content: 'Done.' }, finish_reason: 'stop' }
    await sendStream(response, [`data: ${JSON.stringify({ choices: [choice] })}\n\n`, 'data: [DONE]\n\n'])
  })
  projectId = (await api.addProject('DEMO')).id
  admin = await (await api.person(null, undefined, 'org_admin')).signIn()
  const person = await api.person('developer', projectId)
  memberToken = person.call
  member = await person.signIn()
})

const list = async (call = member) => ToolListSchema.parse((await call('GET', '/tools')).json()).groups
const toolIn = (groups: ToolSet[], name: string) =>
  groups.flatMap(({ tools }) => tools).find((one) => one.name === name)
const flip = async (input: object, call = admin) => call('PATCH', '/tools', input)
async function addServer() {
  const input = { transport: 'http', name: 'Notes', url: mcp.url }
  const { id } = (await admin('POST', '/mcp/servers', input)).json() as { id: string }
  expect((await admin('POST', `/mcp/servers/${id}/test`)).json().lastTest.ok).toBe(true)
  return id
}
async function startChat(input: object = {}) {
  const { id } = (await member('POST', '/chat/sessions', { projectId, ...input })).json() as { id: string }
  const post = async (path: string, body: object) => (await member('POST', `/chat/sessions/${id}/${path}`, body)).body
  const events = (body: string) => [...body.matchAll(/^data: (.+)$/gm)].map(([, data]) => JSON.parse(data!))
  return {
    say: async (content = 'Hi') => events(await post('turns', { content })),
    answer: async ({ callId, signature }: { callId: string; signature: string }) =>
      events(await post('approvals', { callId, signature, approved: true })),
  }
}
const sentTools = () =>
  ((provider.requests.at(-1)!.body!.tools ?? []) as { function: { name: string } }[]).map((tool) => tool.function.name)
const results = (events: { type: string; ok?: boolean; content?: string }[]) =>
  events.filter(({ type }) => type === 'tool_result')

describe('the list', () => {
  it('has every tool by group, with what it does and who has it, for everyone', async () => {
    const server = await addServer()
    const groups = await list()
    expect(groups.map(({ id, kind, name, enabled }) => [id, kind, name, enabled])).toEqual([
      ['builtin', 'builtin', 'Built in', true],
      ['web', 'web', 'Web', false],
      [server, 'mcp', 'Notes', true],
    ])
    const names = groups[0]!.tools.map(({ name }) => name)
    expect(new Set(names).size).toBe(names.length)
    expect(toolIn(groups, 'update_story')).toMatchObject({ access: 'write', enabled: true, assistants: ['Stories'] })
    expect(toolIn(groups, 'remember')!.assistants).toHaveLength(10)
    expect(toolIn(groups, 'mcp__notes__echo')).toMatchObject({ label: 'Echo', access: 'read', isNew: false })
    expect(toolIn(groups, 'mcp__notes__write')).toMatchObject({ access: 'write', assistants: [] })
    expect(await list(memberToken)).toEqual(groups)
  })

  it('marks a tool as new when a later test finds it', async () => {
    const id = await addServer()
    mcp.tools = [...mcp.tools, { name: 'extra' }]
    // A chat does not get a tool that no admin could see.
    const { say } = await startChat({ attachments: [{ kind: 'mcp', id }] })
    await say()
    expect(sentTools()).toContain('mcp__notes__echo')
    expect(sentTools()).not.toContain('mcp__notes__extra')

    await admin('POST', `/mcp/servers/${id}/test`)
    const groups = await list()
    expect(groups[2]!.tools.filter(({ isNew }) => isNew).map(({ name }) => name)).toEqual(['mcp__notes__extra'])
  })

  it('says why a server has no tools', async () => {
    await admin('POST', '/mcp/servers', { transport: 'http', name: 'Notes', url: mcp.url })
    await admin('POST', '/mcp/servers', { transport: 'stdio', name: 'Local', command: 'npx' })
    const [, , remote, local] = await list()
    expect(remote!.problem).toContain('tested')
    expect(local!.problem).toContain('computer')
  })
})

describe('a switch', () => {
  it('belongs to organization admins who are signed in to the web app, and is in the audit log', async () => {
    const off = { group: 'builtin', tool: 'update_story', enabled: false }
    expect((await flip(off, member)).statusCode).toBe(403)
    expect((await flip(off, memberToken)).statusCode).toBe(403)
    expect(toolIn(await list(), 'update_story')!.enabled).toBe(true)

    for (const enabled of [false, false, true]) {
      const groups = ToolListSchema.parse((await flip({ ...off, enabled })).json()).groups
      expect(toolIn(groups, 'update_story')!.enabled).toBe(enabled)
    }
    const entries = (await api.db.select().from(auditLog).orderBy(desc(auditLog.createdAt))).filter(
      ({ targetType }) => targetType === 'tool',
    )
    // The second one changed nothing.
    expect(entries.map(({ action, targetId }) => [action, targetId])).toEqual([
      ['tool.switched_on', 'update_story'],
      ['tool.switched_off', 'update_story'],
    ])
    for (const wrong of [{ group: 'builtin', tool: 'nothing' }, { group: crypto.randomUUID() }]) {
      expect((await flip({ ...wrong, enabled: false })).statusCode).toBe(404)
    }
  })

  it('takes a tool away from the model and refuses a call to it, in a chat that is open', async () => {
    const chat = await startChat()
    await chat.say()
    expect(sentTools()).toContain('list_stories')
    await flip({ group: 'builtin', tool: 'list_stories', enabled: false })
    wanted = [['list_stories', {}]]
    expect(results(await chat.say())).toMatchObject([{ ok: false }])
    expect(sentTools()).not.toContain('list_stories')
    expect(sentTools()).toContain('list_projects')
    const options = ChatOptionListSchema.parse((await member('GET', '/chat/options?project=DEMO')).json()).options
    expect(options.map(({ id }) => id)).not.toContain('list_stories')
  })

  it('refuses a call that the model made before the switch, and a card from before it', async () => {
    const chat = await startChat({ attachments: [{ kind: 'mcp', id: await addServer() }] })
    wanted = [['list_projects', {}]]
    meanwhile = () => flip({ group: 'builtin', tool: 'list_projects', enabled: false })
    const [refused] = results(await chat.say())
    expect(refused).toMatchObject({ ok: false, content: expect.stringContaining('switched it off') })

    meanwhile = async () => {}
    wanted = [['mcp__notes__write', {}]]
    const { card } = (await chat.say()).find(({ type }) => type === 'approval_required')
    const { id: group } = (await list())[2]!
    await flip({ group, tool: 'mcp__notes__write', enabled: false })
    expect(results(await chat.answer(card))).toMatchObject([{ ok: false }])
    expect(mcp.count('tools/call')).toBe(0)
  })

  it('switches a group, and keeps the switches in it', async () => {
    const id = await addServer()
    await flip({ group: id, tool: 'mcp__notes__write', enabled: false })
    const chat = await startChat({ attachments: [{ kind: 'mcp', id }] })
    await chat.say()
    expect(sentTools().filter((name) => name.startsWith('mcp__'))).toEqual(['mcp__notes__echo'])
    // The names of its tools change with the name of the server. The switch stays.
    await admin('PATCH', `/mcp/servers/${id}`, { name: 'Diary' })
    await chat.say()
    expect(sentTools().filter((name) => name.startsWith('mcp__'))).toEqual(['mcp__diary__echo'])

    await flip({ group: id, enabled: false })
    await flip({ group: 'builtin', enabled: false })
    await chat.say()
    expect(provider.requests.at(-1)!.body).not.toHaveProperty('tools')
    await flip({ group: id, enabled: true })
    await chat.say()
    expect(sentTools()).toEqual(['mcp__diary__echo'])
    expect((await list()).map(({ enabled }) => enabled)).toEqual([false, false, true])
  })
})

it('a trial shows what a server has, and saves nothing', async () => {
  const input = { transport: 'http', name: 'Notes', url: mcp.url }
  const good = await admin('POST', '/mcp/servers/try', input)
  expect(good.json()).toMatchObject({ problem: null, tools: [{ name: 'mcp__notes__echo' }, { readOnly: false }] })
  mcp.instead = (_request, response) => {
    response.writeHead(401).end()
    return true
  }
  const bad = (await admin('POST', '/mcp/servers/try', input)).json()
  expect(bad).toEqual({ problem: expect.any(String), tools: [] })
  expect((await member('POST', '/mcp/servers/try', input)).statusCode).toBe(403)
  const command = { transport: 'stdio', name: 'Local', command: 'npx' }
  expect((await admin('POST', '/mcp/servers/try', command)).statusCode).toBe(409)
  expect(await api.db.select().from(mcpServers)).toEqual([])
})
