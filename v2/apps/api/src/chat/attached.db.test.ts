// What a person attaches to a chat and the modes of a chat, over HTTP, against a fake AI provider and a fake MCP server.
import {
  ChatOptionListSchema,
  ChatSessionDetailSchema,
  ChatStreamEventSchema,
  type ApprovalCard,
  type ChatAttachmentInput,
  type ChatStreamEvent,
  type ProjectRole,
} from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { sendStream, startFakeProvider } from '../ai/fakeProvider.js'
import { agents, chatSessions, mcpServers, organizations, projectAgents, skills, workflows } from '../db/schema.js'
import { startFakeMcp } from '../mcp/fakeMcpServer.js'
import { CredentialCipher } from '../repos/cipher.js'

interface Reply {
  text?: string
  calls?: [name: string, args: object][]
}
interface Sent {
  model: string
  messages: { role: string; content: string; tool_calls?: unknown[] }[]
  tools?: { function: { name: string; description: string; parameters: object } }[]
}

let api: Awaited<ReturnType<typeof openTestApi>>
let provider: Awaited<ReturnType<typeof startFakeProvider>>
let mcp: Awaited<ReturnType<typeof startFakeMcp>>
let projectId: string
let replies: Reply[]
let lead: Person
let calls = 0

beforeAll(async () => {
  ;[provider, mcp] = await Promise.all([startFakeProvider(), startFakeMcp()])
  const settings = { apiKey: 'key', chatModel: 'chat-model', embeddingModel: null, contextWindow: 128_000 }
  const cipher = new CredentialCipher(Buffer.alloc(32, 7).toString('base64'))
  api = await openTestApi({ ai: { baseUrl: provider.url, ...settings }, cipher, allowPrivateMcp: true })
})
afterAll(async () => {
  await Promise.all([api?.close(), provider?.close(), mcp?.close()])
})
beforeEach(async () => {
  await api.reset()
  await api.db.delete(mcpServers)
  mcp.reset()
  projectId = (await api.addProject('DEMO')).id
  provider.requests.length = 0
  replies = []
  provider.answer(async (request, response) => {
    if (request.method === 'GET') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ data: [{ id: 'chat-model' }, { id: 'agent-model' }] }))
      return
    }
    const { text = '', calls: wanted = [] } = replies.shift() ?? { text: 'Done.' }
    const delta = (value: object, finish: string | null = null) =>
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: value, finish_reason: finish }] })}\n\n`
    await sendStream(response, [
      ...(text ? [delta({ content: text })] : []),
      ...wanted.map(([name, args], index) => {
        const call = { name, arguments: JSON.stringify(args) }
        return delta({ tool_calls: [{ index, id: `id_${++calls}`, function: call }] })
      }),
      delta({}, wanted.length > 0 ? 'tool_calls' : 'stop'),
      'data: [DONE]\n\n',
    ])
  })
  lead = await person('lead')
})

type Person = Awaited<ReturnType<typeof person>>

async function person(role: ProjectRole | null, orgRole?: 'org_admin') {
  const { call, caller } = await api.person(role, projectId, orgRole)
  const stream = async (path: string, payload: object): Promise<ChatStreamEvent[]> => {
    const response = await call('POST', `/chat/sessions/${path}`, payload)
    expect(response.statusCode, response.body).toBe(200)
    return [...response.body.matchAll(/^data: (.+)$/gm)].map(([, data]) =>
      ChatStreamEventSchema.parse(JSON.parse(data!)),
    )
  }
  return {
    call,
    caller,
    async start(input: object = {}) {
      const response = await call('POST', '/chat/sessions', { projectId, ...input })
      expect(response.statusCode, response.body).toBe(201)
      return response.json().id as string
    },
    change: (id: string, input: object) => call('PATCH', `/chat/sessions/${id}`, input),
    say: (id: string, content = 'Hello') => stream(`${id}/turns`, { content }),
    answer: (id: string, { callId, signature }: ApprovalCard, approved = true) =>
      stream(`${id}/approvals`, { callId, signature, approved }),
    detail: async (id: string) => ChatSessionDetailSchema.parse((await call('GET', `/chat/sessions/${id}`)).json()),
    options: async (project: string | null = 'DEMO') =>
      ChatOptionListSchema.parse((await call('GET', `/chat/options${project ? `?project=${project}` : ''}`)).json())
        .options,
  }
}

const sent = () => provider.requests.filter(({ method }) => method === 'POST').at(-1)!.body as unknown as Sent
const system = () => sent().messages[0]!.content
const toolNames = () => (sent().tools ?? []).map((tool) => tool.function.name)
const cardsIn = (events: ChatStreamEvent[]) =>
  events.flatMap((event) => (event.type === 'approval_required' ? [event.card] : []))
const notesIn = (events: ChatStreamEvent[]) => events.flatMap((event) => (event.type === 'note' ? [event.text] : []))
const resultsIn = (events: ChatStreamEvent[]) =>
  events.flatMap((event) => (event.type === 'tool_result' ? [{ ok: event.ok, content: event.content! }] : []))

async function addAgent(
  values: Partial<typeof agents.$inferInsert> = {},
  enabled = true,
): Promise<ChatAttachmentInput> {
  const common = { source: 'platform', projectId, stage: 'plan', description: '' } as const
  const entry = { ...common, slug: 'helper', name: 'Helper', instructions: 'Answer like a pirate.', ...values }
  const [row] = await api.db.insert(agents).values(entry).returning()
  await api.db.insert(projectAgents).values({ projectId, agentId: row!.id, enabled })
  return { kind: 'agent', id: row!.id }
}
async function addSkill(values: Partial<typeof skills.$inferInsert> = {}): Promise<ChatAttachmentInput> {
  const common = { source: 'platform', projectId, description: '' } as const
  const entry = { ...common, slug: 'style', name: 'House style', instructions: 'Write short words.', ...values }
  const [row] = await api.db.insert(skills).values(entry).returning()
  return { kind: 'skill', id: row!.id }
}
async function addServer(values: Partial<typeof mcpServers.$inferInsert> = {}): Promise<ChatAttachmentInput> {
  const [organization] = await api.db.select().from(organizations)
  const foundTools = [
    { name: 'echo', title: 'Echo', description: 'Says it again.', readOnly: true },
    { name: 'write', title: null, description: 'Changes something.', readOnly: false },
  ]
  const common = { orgId: organization!.id, transport: 'http', url: mcp.url, foundTools, testedAt: new Date() } as const
  const [row] = await api.db
    .insert(mcpServers)
    .values({ ...common, name: 'Notes', slug: 'notes', ...values })
    .returning()
  return { kind: 'mcp', id: row!.id }
}

describe('what is attached', () => {
  it('is stored with the mode, and gives the instructions, model and skills to the chat', async () => {
    const agent = await addAgent({ model: 'agent-model' })
    const skill = await addSkill()
    await addSkill({ slug: 'review', name: 'Review', instructions: 'Look twice.' })
    await addSkill({ slug: 'other', name: 'Other', instructions: 'Not of this agent.' })
    const data = { agentSlug: 'helper', skills: ['review', 'style'] }
    const nodes = [{ id: 'a', label: 'Plan', kind: 'agent', data }]
    const spec = { nodes, edges: [] } as unknown as typeof workflows.$inferInsert.spec
    await api.db.insert(workflows).values({ projectId, name: 'Flow', description: '', spec })

    const id = await lead.start({ attachments: [agent, skill] })
    expect((await lead.detail(id)).session).toMatchObject({
      mode: 'normal',
      attachments: [
        { ...agent, name: 'Helper' },
        { ...skill, name: 'House style' },
      ],
    })
    expect(notesIn(await lead.say(id))).toEqual([])
    expect(sent().model).toBe('agent-model')
    for (const text of ['Answer like a pirate.', 'Write short words.', 'Look twice.']) expect(system()).toContain(text)
    expect(system()).not.toContain('Not of this agent.')
    // The attached skill is one of the agent as well, and is sent once.
    expect(system().split('Write short words.')).toHaveLength(2)
    // The rules come first.
    expect(system().indexOf('## Rules')).toBeLessThan(system().indexOf('Answer like a pirate.'))

    // A model that the person picked wins.
    await lead.change(id, { model: 'chat-model', mode: 'ask' })
    await lead.say(id)
    expect(sent().model).toBe('chat-model')
    expect((await lead.detail(id)).session).toMatchObject({ mode: 'ask', attachments: [{}, {}] })
  })

  it('does not change a chat that has nothing attached', async () => {
    const id = await lead.start()
    await lead.say(id)
    expect((await lead.detail(id)).session).toMatchObject({ mode: 'normal', attachments: [] })
    expect(system()).not.toContain('Attached to this chat')
    expect(sent().model).toBe('chat-model')
  })

  it('says so when the model of the agent is not there', async () => {
    const id = await lead.start({ attachments: [await addAgent({ model: 'far-away' })] })
    expect(notesIn(await lead.say(id))).toEqual([expect.stringContaining('far-away')])
    expect(sent().model).toBe('chat-model')
  })

  it('can only be what the person may see and use in the project of the chat', async () => {
    const other = (await api.addProject('OTHER')).id
    const refused: [ChatAttachmentInput, string][] = [
      [await addAgent({ slug: 'off' }, false), 'switched off'],
      [await addSkill({ slug: 'theirs', projectId: other }), 'not in the project'],
      [await addSkill({ slug: 'high', minProjectRole: 'owner' }), 'role'],
      [{ kind: 'skill', id: 'no-uuid' }, 'not in the project'],
      [await addServer({ name: 'Off', slug: 'off', enabled: false }), 'switched it off'],
      [
        await addServer({ name: 'Local', slug: 'local', transport: 'stdio', url: null, command: 'npx' }),
        'runs on your computer',
      ],
      [await addServer({ name: 'Untested', slug: 'untested', testedAt: null }), 'test it first'],
      [{ kind: 'mcp', id: crypto.randomUUID() }, 'removed'],
      [{ kind: 'tool', id: 'mcp__gone__echo' }, 'removed'],
      [{ kind: 'tool', id: 'nothing' }, 'no such tool'],
      // It is the tool for drafts of an assistant, and not one to attach.
      [{ kind: 'tool', id: 'update_draft' }, 'no such tool'],
    ]
    const id = await lead.start()
    const offered = await lead.options()
    for (const [attachment, reason] of refused) {
      const response = await lead.change(id, { attachments: [attachment] })
      expect([response.statusCode, response.json().error]).toEqual([422, 'cannot_attach'])
      expect(response.json().message).toContain(reason)
      expect(offered).not.toContainEqual(expect.objectContaining(attachment))
    }
    const viewer = await person('viewer')
    const edit = { kind: 'tool', id: 'update_story' }
    expect(offered).toContainEqual(expect.objectContaining(edit))
    expect(await viewer.options()).not.toContainEqual(expect.objectContaining(edit))
    expect((await viewer.change(await viewer.start(), { attachments: [edit] })).statusCode).toBe(422)
    // A project that they cannot see looks like one that does not exist.
    const stranger = await api.person(null)
    expect((await stranger.call('GET', '/chat/options?project=DEMO')).statusCode).toBe(404)
    // Two agents would contradict each other.
    const two = [await addAgent({ slug: 'one' }), await addAgent({ slug: 'two' })]
    expect((await lead.change(id, { attachments: two })).statusCode).toBe(400)
  })

  it('is left out with a note when it is gone by the next message, and can still be removed', async () => {
    const attachments = [await addAgent(), await addSkill(), await addServer()]
    const id = await lead.start({ attachments })
    await lead.say(id)
    expect(toolNames()).toContain('mcp__notes__echo')

    await api.db.update(projectAgents).set({ enabled: false })
    await api.db.delete(skills).where(eq(skills.id, attachments[1]!.id))
    await api.db.update(mcpServers).set({ enabled: false })
    const events = await lead.say(id, 'Again')
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'complete' })
    const notes = notesIn(events)
    expect(notes).toHaveLength(3)
    for (const [i, name] of ['Helper', 'House style', 'Notes'].entries()) expect(notes[i]).toContain(name)
    expect(system()).not.toContain('pirate')
    expect(toolNames()).not.toContain('mcp__notes__echo')

    const { leftOut, messages } = await lead.detail(id)
    expect(leftOut.map(({ kind }) => kind)).toEqual(['agent', 'skill', 'mcp'])
    expect(messages.at(-1)!.metadata).toMatchObject({ notes })
    const response = await lead.change(id, { attachments: attachments.slice(0, 1) })
    expect(response.json().attachments).toEqual([{ ...attachments[0], name: 'Helper' }])
  })

  it('is checked against the role the person has by then', async () => {
    const id = await lead.start({ attachments: [await addSkill({ minProjectRole: 'lead' })] })
    const admin = await person(null, 'org_admin')
    const path = `/projects/DEMO/members/${lead.caller.me.user.id}`
    expect((await admin.call('PATCH', path, { role: 'viewer' })).statusCode).toBe(200)
    expect(notesIn(await lead.say(id))).toEqual([expect.stringContaining('role')])
    expect(system()).not.toContain('Write short words.')
  })
})

describe('an MCP server', () => {
  it('gives its tools, and only those that say that they read run without a yes', async () => {
    const id = await lead.start({ attachments: [await addServer()] })
    replies = [{ calls: [['mcp__notes__echo', { say: 'hi' }]] }, { calls: [['mcp__notes__write', { say: 'ho' }]] }]
    const events = await lead.say(id)
    expect(resultsIn(events)).toEqual([{ ok: true, content: expect.stringContaining('hi') }])
    const [card] = cardsIn(events)
    expect(card).toMatchObject({
      ...{ tool: 'mcp__notes__write', label: 'write (Notes)', access: 'write', server: 'Notes', input: { say: 'ho' } },
    })
    expect(mcp.count('tools/call')).toBe(1)
    expect((await lead.detail(id)).approvals).toEqual([card])

    expect(resultsIn(await lead.answer(id, card!))[0]).toMatchObject({ ok: true })
    expect(mcp.count('tools/call')).toBe(2)
    const echo = sent().tools!.find((tool) => tool.function.name === 'mcp__notes__echo')!
    expect(echo.function).toMatchObject({ description: 'Says it again.', parameters: { type: 'object' } })
    expect(system()).toContain('belong to these servers: Notes')
  })

  it('can give one tool alone, and the card needs the server to be there still', async () => {
    await addServer()
    const id = await lead.start({ attachments: [{ kind: 'tool', id: 'mcp__notes__write' }] })
    replies = [{ calls: [['mcp__notes__write', {}]] }]
    const [card] = cardsIn(await lead.say(id))
    expect(toolNames().filter((name) => name.startsWith('mcp__'))).toEqual(['mcp__notes__write'])
    await api.db.delete(mcpServers)
    expect(resultsIn(await lead.answer(id, card!))[0]).toMatchObject({ ok: false })
    expect(mcp.count('tools/call')).toBe(0)
  })

  it('that does not answer, or whose tool fails, does not stop the chat', async () => {
    mcp.tools = [
      {
        ...{ name: 'echo', annotations: { readOnlyHint: true } },
        run: () => ({ isError: true, content: [{ type: 'text', text: 'The notebook is full.' }] }),
      },
    ]
    const attachments = [
      await addServer(),
      await addServer({ name: 'Nowhere', slug: 'nowhere', url: 'http://127.0.0.1:1/mcp' }),
    ]
    const id = await lead.start({ attachments })
    replies = [{ calls: [['mcp__notes__echo', {}]] }]
    const events = await lead.say(id)
    expect(notesIn(events)).toEqual([expect.stringContaining('Nowhere')])
    expect(resultsIn(events)).toEqual([{ ok: false, content: expect.stringContaining('The notebook is full.') }])
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'complete' })
  })
})

describe('the modes', () => {
  it('chat only sends no tools, and runs none that the model makes up', async () => {
    const id = await lead.start({ attachments: [await addServer()] })
    replies = [{ text: 'Looking.', calls: [['list_stories', {}]] }, { text: 'None.' }]
    await lead.say(id)
    expect(toolNames()).toContain('list_stories')

    await lead.change(id, { mode: 'chat' })
    const asked = mcp.seen.length
    replies = [{ calls: [['list_stories', {}]] }]
    const events = await lead.say(id, 'And now?')
    expect(sent()).not.toHaveProperty('tools')
    expect(sent()).not.toHaveProperty('tool_choice')
    // A provider can refuse calls in the conversation when there are no tools.
    expect(sent().messages.filter(({ role, tool_calls }) => role === 'tool' || tool_calls)).toEqual([])
    expect(sent().messages.map(({ content }) => content)).toContain('Looking.')
    expect(resultsIn(events)).toEqual([{ ok: false, content: expect.stringContaining('cannot use this tool') }])
    expect(mcp.seen).toHaveLength(asked)
  })

  it('ask first waits for a yes for every call, also one that only reads', async () => {
    const id = await lead.start({ mode: 'ask', attachments: [await addServer()] })
    replies = [
      {
        calls: [
          ['list_stories', {}],
          ['mcp__notes__echo', { say: 'hi' }],
          ['remember', { level: 'personal', text: 'Short.' }],
        ],
      },
    ]
    const events = await lead.say(id)
    expect(resultsIn(events)).toEqual([])
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'awaiting_approval' })
    const cards = cardsIn(events)
    expect(cards.map(({ access }) => access)).toEqual(['read', 'read', 'remember'])
    expect(mcp.count('tools/call')).toBe(0)

    expect(resultsIn(await lead.answer(id, cards[0]!))[0]).toMatchObject({ ok: true })
    expect(resultsIn(await lead.answer(id, cards[1]!, false))[0]).toMatchObject({ ok: false })
    expect(mcp.count('tools/call')).toBe(0)
    const last = await lead.answer(id, cards[2]!)
    expect(resultsIn(last)[0]).toMatchObject({ ok: true })
    expect(last.at(-1)).toEqual({ type: 'done', reason: 'complete' })
    expect((await lead.detail(id)).remembered).toMatchObject([{ text: 'Short.' }])
  })

  it('ask first works without a project', async () => {
    const id = await lead.start({ mode: 'ask', projectId: null })
    replies = [{ calls: [['list_projects', {}]] }]
    const [card] = cardsIn(await lead.say(id))
    expect(card).toMatchObject({ projectKey: null, server: null })
    expect(resultsIn(await lead.answer(id, card!))[0]!.content).toContain('DEMO')
  })

  it.each(['normal', 'ask'] as const)('%s asks before a change', async (mode) => {
    const owner = await person('owner')
    // The general assistant cannot change anything without it.
    const id = await owner.start({ mode, attachments: [{ kind: 'tool', id: 'update_project' }] })
    replies = [{ calls: [['update_project', { name: 'Renamed' }]] }]
    const [card] = cardsIn(await owner.say(id))
    expect(card).toMatchObject({ tool: 'update_project', access: 'write', projectKey: 'DEMO' })
  })

  it('refuses a mode that does not exist', async () => {
    expect((await lead.change(await lead.start(), { mode: 'agent' })).statusCode).toBe(400)
  })
})

describe('a proposal to attach something', () => {
  it('is a card with the name, and attaches it after a yes', async () => {
    const before = await addAgent({ slug: 'old', name: 'Old one' })
    const skill = await addSkill()
    const agent = await addAgent()
    const id = await lead.start({ attachments: [before, skill] })
    replies = [
      { calls: [['list_attachable', { search: 'helper' }]] },
      { calls: [['propose_attachment', { ...agent, reason: 'It knows ships.' }]] },
    ]
    const events = await lead.say(id)
    expect(resultsIn(events)[0]!.content).toContain(agent.id)
    const [card] = cardsIn(events)
    expect(card!.label).toBe('Attach the agent Helper to this chat')
    expect((await lead.detail(id)).session.attachments).toHaveLength(2)

    await lead.answer(id, card!)
    // One agent at a time.
    expect((await lead.detail(id)).session.attachments).toEqual([
      { ...skill, name: 'House style' },
      { ...agent, name: 'Helper' },
    ])
    // It counts for the rest of this answer.
    expect(system()).toContain('Answer like a pirate.')
  })

  it('has no card when the thing does not exist, is not for this person or is attached already', async () => {
    const skill = await addSkill()
    const hidden = await addSkill({ slug: 'high', name: 'High', minProjectRole: 'owner' })
    const id = await lead.start({ attachments: [skill] })
    for (const one of [{ kind: 'skill', id: crypto.randomUUID() }, hidden, skill]) {
      replies = [{ calls: [['propose_attachment', { ...one, reason: 'Good.' }]] }]
      const events = await lead.say(id)
      expect(cardsIn(events)).toEqual([])
      expect(resultsIn(events)).toMatchObject([{ ok: false }])
    }
    expect((await lead.detail(id)).session.attachments).toHaveLength(1)
  })

  it('attaches nothing after a no', async () => {
    const id = await lead.start()
    replies = [{ calls: [['propose_attachment', { ...(await addSkill()), reason: 'Good.' }]] }]
    const [card] = cardsIn(await lead.say(id))
    expect(resultsIn(await lead.answer(id, card!, false))).toMatchObject([{ ok: false }])
    const [row] = await api.db.select().from(chatSessions).where(eq(chatSessions.id, id))
    expect(row!.attachments).toEqual([])
  })
})
