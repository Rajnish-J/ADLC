// A chat that becomes a project, or moves to one: the assistant proposes it, and the person decides (#236).
import { ChatSessionDetailSchema, ChatStreamEventSchema, type ChatStreamEvent, type OrgRole } from '@adlc/contracts'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { sendStream, startFakeProvider } from '../ai/fakeProvider.js'
import { projects } from '../db/schema.js'

type Call = [name: string, args: object]
interface Sent {
  messages: { content: string }[]
  tools?: { function: { name: string } }[]
}

let api: Awaited<ReturnType<typeof openTestApi>>
let provider: Awaited<ReturnType<typeof startFakeProvider>>
let demo: string
let replies: Call[]
let calls = 0

beforeAll(async () => {
  provider = await startFakeProvider()
  const settings = { apiKey: 'key', chatModel: 'chat-model', embeddingModel: null, contextWindow: 128_000 }
  api = await openTestApi({ ai: { baseUrl: provider.url, ...settings } })
})
afterAll(async () => {
  await Promise.all([api?.close(), provider?.close()])
})
beforeEach(async () => {
  await api.reset()
  demo = (await api.addProject('DEMO')).id
  provider.requests.length = 0
  replies = []
  provider.answer(async (_, response) => {
    const call = replies.shift()
    const choice = (delta: object, finish: string | null) =>
      `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
    const wanted = call && { name: call[0], arguments: JSON.stringify(call[1]) }
    await sendStream(response, [
      wanted
        ? choice({ tool_calls: [{ index: 0, id: `id_${++calls}`, function: wanted }] }, null)
        : choice({ content: 'Done.' }, null),
      choice({}, wanted ? 'tool_calls' : 'stop'),
      'data: [DONE]\n\n',
    ])
  })
})

/** Somebody with a chat. In the project DEMO as a developer, unless they are an organization admin. */
async function chatOf(orgRole?: OrgRole, projectId: string | null = null, assistant = 'default') {
  const { call } = await api.person(orgRole === 'org_admin' ? null : 'developer', demo, orgRole)
  const { id } = (await call('POST', '/chat/sessions', { projectId, assistant })).json() as { id: string }
  const stream = async (path: string, payload: object): Promise<ChatStreamEvent[]> => {
    const { statusCode, body } = await call('POST', `/chat/sessions/${id}/${path}`, payload)
    expect(statusCode, body).toBe(200)
    return [...body.matchAll(/^data: (.+)$/gm)].map(([, data]) => ChatStreamEventSchema.parse(JSON.parse(data!)))
  }
  const detail = async () => ChatSessionDetailSchema.parse((await call('GET', `/chat/sessions/${id}`)).json())
  return {
    call,
    detail,
    projectId: async () => (await detail()).session.projectId,
    async say(reply: Call) {
      replies = [reply]
      const events = await stream('turns', { content: 'Hello' })
      const card = events.flatMap((event) => (event.type === 'approval_required' ? [event.card] : []))[0]
      const result = events.flatMap((event) => (event.type === 'tool_result' ? [event] : []))[0]
      return { card, result, draft: (await detail()).drafts[0] }
    },
    answer: ({ callId, signature }: { callId: string; signature: string }, approved: boolean) =>
      stream('approvals', { callId, signature, approved }),
  }
}

const sent = () => provider.requests.filter(({ method }) => method === 'POST').at(-1)!.body as unknown as Sent
const toolNames = () => sent().tools!.map((tool) => tool.function.name)
const move = (project: string): Call => ['move_chat', { project, reason: 'You talk about its stories.' }]
const payments: Call = ['propose_project', { data: { name: 'Payments', key: 'PAY', description: 'Takes money.' } }]

it('moves to a project only after a yes, and the rest of the answer is about it', async () => {
  const chat = await chatOf()
  const { card } = await chat.say(move('demo'))
  expect(card).toMatchObject({ label: expect.stringMatching(/^Move this chat to DEMO /), access: 'write' })
  expect(await chat.projectId()).toBeNull()

  await chat.answer(card!, false)
  expect(await chat.projectId()).toBeNull()

  await chat.answer((await chat.say(move('DEMO'))).card!, true)
  expect(await chat.projectId()).toBe(demo)
  expect(sent().messages[0]!.content).toContain('The chat is about the project DEMO')
})

it('has no card for a project that the person cannot see, or where the chat is already', async () => {
  await api.addProject('SECRET')
  const chat = await chatOf(undefined, demo)
  for (const project of ['SECRET', 'NOWHERE', 'DEMO']) {
    const { card, result } = await chat.say(move(project))
    expect(card).toBeUndefined()
    expect(result).toMatchObject({ ok: false })
  }
  // Nobody learns from the answer that SECRET exists.
  const texts = (await chat.detail()).messages.filter(({ role }) => role === 'tool').map(({ content }) => content)
  expect(texts[0]).toBe(texts[1])
  expect(await chat.projectId()).toBe(demo)
})

it('becomes a project when the person submits the draft, and not before', async () => {
  const chat = await chatOf('org_admin')
  const { draft, card } = await chat.say(payments)
  expect(card).toBeUndefined()
  expect(draft).toMatchObject({ kind: 'project', status: 'open', problems: [] })
  // The model hears what is in the draft, also with an assistant that has none of its own.
  expect(sent().messages[0]!.content).toContain('This is the draft as it is now.')
  expect(await api.db.select().from(projects)).toHaveLength(1)
  expect(await chat.projectId()).toBeNull()

  const submitted = await chat.call('POST', `/chat/drafts/${draft!.id}/submit`, { version: draft!.version })
  expect(submitted.json()).toMatchObject({ status: 'submitted', result: { projectKey: 'PAY', warnings: [] } })
  expect(await chat.projectId()).toBe(submitted.json().result.created[0].id)
  expect((await api.audit()).at(-1)).toMatchObject({ action: 'project.created', client: 'api:chat' })
})

it('stays in its project when another one is created from it', async () => {
  const chat = await chatOf('org_admin', demo, 'projects')
  const { draft } = await chat.say(['update_draft', payments[1]])
  await chat.call('POST', `/chat/drafts/${draft!.id}/submit`, { version: draft!.version })
  expect(await api.db.select().from(projects)).toHaveLength(2)
  expect(await chat.projectId()).toBe(demo)
})

it('proposes a new project only to who may create one, and only without a project', async () => {
  const member = await chatOf()
  expect((await member.say(payments)).result).toMatchObject({ ok: false })
  expect(toolNames()).not.toContain('propose_project')
  expect(toolNames()).toContain('move_chat')
  expect((await member.detail()).drafts).toEqual([])

  const admin = await chatOf('org_admin', demo)
  const { result, draft } = await admin.say(payments)
  expect(result).toMatchObject({ ok: false, content: expect.stringContaining('about a project already') })
  expect(draft).toBeUndefined()

  // The assistant for projects has its own tool for this.
  const specialist = await chatOf('org_admin', null, 'projects')
  await specialist.say(['list_projects', {}])
  expect(toolNames()).toContain('update_draft')
  expect(toolNames()).not.toContain('propose_project')
})
