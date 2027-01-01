// The assistants over HTTP, against a fake AI provider: streaming, tools, approval cards and drafts.
import { generateKeyPairSync } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  AUDIT_CLIENT_HEADER,
  ChatAssistantListSchema,
  ChatDraftSchema,
  ChatSessionDetailSchema,
  ChatStreamEventSchema,
  type ApprovalCard,
  type ChatAssistant,
  type ChatDraft,
  type ChatStreamEvent,
} from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { importJWK, SignJWT } from 'jose'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { sendJson, sendStream, startFakeProvider } from '../ai/fakeProvider.js'
import { buildApp } from '../app.js'
import { createSession as createSignIn, hashSessionId } from '../auth/sessions.js'
import { createAccessToken } from '../auth/tokens.js'
import {
  chatDrafts,
  chatMessages,
  chatRatings,
  projectMembers,
  projectRepositories,
  projects,
  stories,
  storyTasks,
} from '../db/schema.js'
import { createStory } from '../stories/service.js'

const ISSUER = 'http://localhost:3000'
const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
const publicKey = { kty: 'OKP', crv: 'Ed25519', kid: 'k', x: x! } as const

/** What the model answers to one request: text, calls, or something of its own. */
type Reply =
  { text?: string; calls?: [name: string, args: unknown, id?: string][] } | ((response: ServerResponse) => unknown)

let api: Awaited<ReturnType<typeof openTestApi>>
let provider: Awaited<ReturnType<typeof startFakeProvider>>
let app: ReturnType<typeof buildApp>
let projectId: string
let replies: Reply[]
let lead: Person
let calls = 0

const data = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`
const delta = (value: object, finish: string | null = null) =>
  data({ choices: [{ index: 0, delta: value, finish_reason: finish }] })

function chunks({ text = '', calls: wanted = [] }: Exclude<Reply, (r: ServerResponse) => unknown>): string[] {
  return [
    ...(text.match(/.{1,5}/gs) ?? []).map((content) => delta({ content })),
    ...wanted.map(([name, args, id = `id_${++calls}`], index) =>
      delta({
        tool_calls: [
          { index, id, function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } },
        ],
      }),
    ),
    delta({}, wanted.length > 0 ? 'tool_calls' : 'stop'),
    'data: [DONE]\n\n',
  ]
}

beforeAll(async () => {
  api = await openTestApi()
  provider = await startFakeProvider()
  app = buildApp(
    { db: api.db, publicKeys: [publicKey], issuer: ISSUER },
    {
      ai: {
        baseUrl: provider.url,
        apiKey: 'key',
        chatModel: 'chat-model',
        embeddingModel: null,
        contextWindow: 128_000,
      },
      // Nothing listens there.
      orchestrator: { url: 'http://127.0.0.1:1', token: 'token' },
    },
  )
})
afterAll(async () => {
  await app?.close()
  await provider?.close()
  await api?.close()
})
beforeEach(async () => {
  await api.reset()
  projectId = (await api.addProject('DEMO')).id
  provider.requests.length = 0
  replies = []
  provider.answer(async (_request, response) => {
    const reply = replies.shift()
    if (!reply) sendJson(response, 500, {})
    else if (typeof reply === 'function') await reply(response)
    else await sendStream(response, chunks(reply))
  })
  lead = await person('lead')
})

type Person = Awaited<ReturnType<typeof person>>

async function person(...args: Parameters<typeof api.person>) {
  const [role, inProject = projectId, orgRole] = args
  const { id, caller } = await api.person(role, inProject, orgRole)
  const actor = { userId: id, orgId: caller.me.organization.id, authMethod: 'session' } as const
  const { token } = await createAccessToken(api.db, actor, { name: 'Test', expiresInDays: 30 })
  const headers: Record<string, string> = { authorization: `Bearer ${token}` }
  const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object) =>
    app.inject({ method, url: `/api/v1/chat${path}`, headers, ...(payload ? { payload } : {}) })
  /** Sends something that is answered with a stream, and gives its events. */
  const stream = async (path: string, payload: object): Promise<ChatStreamEvent[]> => {
    const response = await call('POST', path, payload)
    expect(response.statusCode, response.body).toBe(200)
    expect(response.headers['content-type']).toContain('text/event-stream')
    return response.body
      .split('\n\n')
      .filter((block) => block.startsWith('data: '))
      .map((block) => ChatStreamEventSchema.parse(JSON.parse(block.slice(6))))
  }
  return {
    id,
    caller,
    headers,
    call,
    async start(assistant: ChatAssistant, about: string | null = projectId) {
      const response = await call('POST', '/sessions', { assistant, projectId: about })
      expect(response.statusCode).toBe(201)
      return response.json().id as string
    },
    say: (session: string, content = 'Hello') => stream(`/sessions/${session}/turns`, { content }),
    answer: (session: string, { callId, signature }: ApprovalCard, approved: boolean, reason?: string) =>
      stream(`/sessions/${session}/approvals`, { callId, signature, approved, ...(reason ? { reason } : {}) }),
    detail: async (session: string) =>
      ChatSessionDetailSchema.parse((await call('GET', `/sessions/${session}`)).json()),
  }
}

const cardsIn = (events: ChatStreamEvent[]) =>
  events.flatMap((event) => (event.type === 'approval_required' ? [event.card] : []))
const textIn = (events: ChatStreamEvent[]) => events.map((event) => (event.type === 'text' ? event.text : '')).join('')
const lastDraft = (events: ChatStreamEvent[]) =>
  events.flatMap((event) => (event.type === 'draft' ? [event.draft] : [])).at(-1)!
/** What the model was sent in its latest request. */
const sent = () =>
  provider.requests.at(-1)!.body as {
    messages: { role: string; content: string; tool_call_id?: string }[]
    tools?: { function: { name: string } }[]
  }

const addStory = (title = 'Old') =>
  createStory(api.db, lead.caller, 'DEMO', {
    title,
    description: '',
    acceptanceCriteria: [],
    status: 'draft',
    priority: 'medium',
    labels: [],
    dueDate: null,
  })
const titleOf = async (id: string) => (await api.db.select().from(stories).where(eq(stories.id, id)))[0]!.title
const rename = (number: number, title = 'New'): [string, unknown] => [
  'update_story',
  { number, changes: { version: 1, title } },
]

/** A chat with one open card, that would rename a story. */
async function withCard(who = lead) {
  const story = await addStory()
  const session = await who.start('stories')
  replies.push({ calls: [rename(story.number)] })
  const events = await who.say(session, 'Rename it')
  return { story, session, events, card: cardsIn(events)[0]! }
}

describe('an answer', () => {
  it('streams text and is kept', async () => {
    const session = await lead.start('default')
    replies.push({ text: 'Hello there, Ada.' })
    const events = await lead.say(session, 'Hi,\nwho are you?')
    expect(events.filter(({ type }) => type === 'text').length).toBeGreaterThan(1)
    expect(textIn(events)).toBe('Hello there, Ada.')
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'complete' })
    const detail = await lead.detail(session)
    expect(detail.session.title).toBe('Hi, who are you?')
    expect(detail.messages).toMatchObject([
      { role: 'user', content: 'Hi,\nwho are you?' },
      { role: 'assistant', content: 'Hello there, Ada.' },
    ])
  })

  it('looks things up over several steps', async () => {
    await addStory('Pay by card')
    const session = await lead.start('default')
    replies.push(
      { calls: [['list_projects', {}]] },
      {
        calls: [
          ['list_stories', { status: 'draft' }],
          ['get_project', {}],
        ],
      },
      { text: 'One story.' },
    )
    const events = await lead.say(session)
    expect(events.filter(({ type }) => type === 'tool_result')).toMatchObject([
      { tool: 'list_projects', ok: true },
      { tool: 'list_stories', ok: true },
      { tool: 'get_project', ok: true },
    ])
    expect(textIn(events)).toBe('One story.')
    const results = sent().messages.filter(({ role }) => role === 'tool')
    expect(results[1]!.content).toContain('Pay by card')
    // The model gets names, not addresses.
    expect(results[2]!.content).toContain(lead.caller.me.user.displayName)
    expect(JSON.stringify(sent())).not.toContain('@example.com')
  })

  it('keeps calls apart when the provider uses an id twice', async () => {
    const session = await lead.start('default')
    replies.push(
      { calls: [['list_projects', {}, 'call_0']] },
      { calls: [['my_stories', {}, 'call_0']] },
      { text: 'Done' },
    )
    await lead.say(session)
    const ids = (await lead.detail(session)).messages.flatMap(({ toolCalls }) => toolCalls.map(({ id }) => id))
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)
  })

  it('stops an assistant that never finishes', async () => {
    const session = await lead.start('memory')
    for (let i = 0; i < 20; i++) replies.push({ calls: [['list_memory', {}]] })
    const events = await lead.say(session)
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'step_limit' })
    expect(provider.requests).toHaveLength(8)
  })

  it('tells the person when the provider fails, and can go on', async () => {
    const session = await lead.start('default')
    expect((await lead.say(session)).at(-1)).toMatchObject({ type: 'error', error: 'ai_rejected' })
    replies.push({ text: 'Back' })
    expect(textIn(await lead.say(session))).toBe('Back')
  })

  it('reads the memory and the repository of the project', async () => {
    await api.db.insert(projectRepositories).values({ projectId, owner: 'octocat', name: 'hello-world' })
    const session = await lead.start('repos')
    replies.push(
      {
        calls: [
          ['get_repository', {}],
          ['list_branches', {}],
          ['list_syncs', {}],
        ],
      },
      { text: 'ok' },
    )
    const events = await lead.say(session)
    expect(events.filter((event) => event.type === 'tool_result' && event.ok)).toHaveLength(3)
    expect(JSON.stringify(sent().messages)).toContain('hello-world')
  })

  it('stops when the person leaves, and keeps what they read', async () => {
    const session = await lead.start('default')
    let left: Promise<unknown> | undefined
    replies.push((response) => {
      left = new Promise((resolve) => response.on('close', resolve))
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(delta({ content: 'Half' }))
    })
    const server = buildApp(
      { db: api.db, publicKeys: [], issuer: ISSUER },
      {
        ai: { baseUrl: provider.url, apiKey: 'k', chatModel: 'm', embeddingModel: null, contextWindow: null },
      },
    )
    await server.listen({ host: '127.0.0.1', port: 0 })
    try {
      const browser = new AbortController()
      const { port } = server.server.address() as AddressInfo
      const response = await fetch(`http://127.0.0.1:${port}/api/v1/chat/sessions/${session}/turns`, {
        method: 'POST',
        headers: { ...lead.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'Hi' }),
        signal: browser.signal,
      })
      const reader = response.body!.getReader()
      expect(new TextDecoder().decode((await reader.read()).value)).toContain('Half')
      // Only one answer at a time.
      const second = await server.inject({
        method: 'POST',
        url: `/api/v1/chat/sessions/${session}/turns`,
        headers: lead.headers,
        payload: { content: 'Again' },
      })
      expect(second.json()).toMatchObject({ error: 'chat_busy' })
      browser.abort()
      await left
      await expect
        .poll(async () => (await lead.detail(session)).messages.at(-1), { timeout: 20_000 })
        .toMatchObject({ role: 'assistant', content: 'Half', metadata: { interrupted: true } })
    } finally {
      await server.close()
    }
  })

  it('keeps what it took and how long its tools ran, and no tokens when the provider does not count them', async () => {
    const session = await lead.start('default')
    const usage = data({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 7 } })
    const [first, last] = [chunks({ calls: [['list_projects', {}]] }), 'data: [DONE]\n\n']
    replies.push((response) => sendStream(response, [...first.slice(0, -1), usage, last]), { text: 'Done' })
    const events = await lead.say(session)
    expect(events.find(({ type }) => type === 'tool_call')).toMatchObject({ arguments: '{}' })
    const result = events.find((event) => event.type === 'tool_result')
    const { messages } = await lead.detail(session)
    expect(result).toEqual({
      type: 'tool_result',
      callId: messages[1]!.toolCalls[0]!.id,
      tool: 'list_projects',
      ok: true,
      content: messages[2]!.content,
      ms: expect.any(Number),
    })
    expect(messages.map(({ metadata }) => metadata)).toEqual([
      null,
      { usage: { model: 'chat-model', promptTokens: 120, completionTokens: 7, ms: expect.any(Number) } },
      { ms: result!.type === 'tool_result' && result!.ms },
      { usage: { model: 'chat-model', ms: expect.any(Number) } },
    ])
  })

  it('needs a provider, a message and a chat of the person', async () => {
    const session = await lead.start('default')
    const turn = (path: string, payload: object, who = lead) => who.call('POST', `/sessions/${path}/turns`, payload)
    expect((await turn(session, { content: ' ' })).statusCode).toBe(400)
    expect((await turn('nothing', { content: 'Hi' })).statusCode).toBe(404)
    expect((await turn(session, { content: 'Hi' }, await person('owner'))).statusCode).toBe(404)

    const without = buildApp({ db: api.db, publicKeys: [], issuer: ISSUER })
    const response = await without.inject({
      method: 'POST',
      url: `/api/v1/chat/sessions/${session}/turns`,
      headers: lead.headers,
      payload: { content: 'Hi' },
    })
    await without.close()
    expect(response.statusCode).toBe(503)
    expect(response.json().error).toBe('ai_not_configured')
    expect((await lead.detail(session)).messages).toEqual([])
  })
})

describe('tools', () => {
  it('are offered by role', async () => {
    const viewer = await person('viewer')
    const names = async (who: Person) => {
      replies.push({ text: 'ok' })
      await who.say(await who.start('stories'))
      return sent().tools!.map((tool) => tool.function.name)
    }
    expect(await names(lead)).toEqual(expect.arrayContaining(['get_story', 'update_story', 'update_draft']))
    const forViewer = await names(viewer)
    expect(forViewer).toContain('get_story')
    expect(forViewer).not.toContain('update_story')
    expect(forViewer).not.toContain('update_draft')

    const list = ChatAssistantListSchema.parse((await viewer.call('GET', '/assistants?project=DEMO')).json())
    const tools = list.assistants.find(({ name }) => name === 'stories')!.tools
    expect(tools.find(({ name }) => name === 'update_story')).toMatchObject({ available: false })
    const outsider = await person(null)
    expect((await outsider.call('GET', '/assistants?project=DEMO')).statusCode).toBe(404)
  })

  it('that were not offered do nothing when the model calls them', async () => {
    const story = await addStory()
    const viewer = await person('viewer')
    const session = await viewer.start('stories')
    replies.push({ calls: [rename(story.number), ['archive_project', {}], ['nothing', {}]] }, { text: 'I cannot' })
    const events = await viewer.say(session)
    expect(cardsIn(events)).toEqual([])
    expect(events.filter((event) => event.type === 'tool_result' && !event.ok)).toHaveLength(3)
    expect(await titleOf(story.id)).toBe('Old')
  })

  it('get checked arguments, and refusals reach the model', async () => {
    const session = await lead.start('stories')
    replies.push(
      {
        calls: [
          ['get_story', { number: 'one' }],
          ['get_story', '{'],
          ['get_story', { number: 99 }],
          ['update_story', { number: 1 }],
        ],
      },
      { text: 'Sorry' },
    )
    const events = await lead.say(session)
    // A change with arguments that cannot work gets no card.
    expect(cardsIn(events)).toEqual([])
    const results = sent().messages.filter(({ role }) => role === 'tool')
    expect(results.map(({ content }) => JSON.parse(content).ok)).toEqual([false, false, false, false])
    expect(results[2]!.content).toContain('no such story')
  })

  it('do not reach a project the person cannot see', async () => {
    await api.addProject('SECRET')
    const session = await lead.start('default')
    replies.push({ calls: [['get_project', { project: 'SECRET' }]] }, { text: 'No' })
    await lead.say(session)
    expect(sent().messages.at(-1)!.content).toContain('There is no such project.')
  })
})

describe('an approval card', () => {
  it('holds a change back until it is approved, and records it as made in a chat', async () => {
    const { story, session, events, card } = await withCard()
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'awaiting_approval' })
    expect(card).toMatchObject({
      tool: 'update_story',
      label: 'Change a story',
      projectKey: 'DEMO',
      input: { number: story.number, changes: { version: 1, title: 'New' } },
    })
    expect(await titleOf(story.id)).toBe('Old')
    // The card is still there after a reload.
    expect((await lead.detail(session)).approvals).toEqual([card])

    replies.push({ text: 'Renamed.' })
    const after = await lead.answer(session, card, true)
    expect(after[0]).toMatchObject({ type: 'tool_result', ok: true })
    expect(textIn(after)).toBe('Renamed.')
    expect(await titleOf(story.id)).toBe('New')
    expect((await lead.detail(session)).approvals).toEqual([])
    expect((await api.audit()).at(-1)).toMatchObject({
      action: 'story.updated',
      actorId: lead.id,
      client: 'api:chat',
    })
    // The model never saw a signature, so it cannot send one back.
    expect(JSON.stringify(provider.requests)).not.toContain(card.signature)
  })

  it('changes nothing when it is rejected, and tells the assistant why', async () => {
    const { story, session, card } = await withCard()
    replies.push({ text: 'What then?' })
    const events = await lead.answer(session, card, false, 'Wrong story')
    expect(events[0]).toMatchObject({ type: 'tool_result', ok: false })
    expect(sent().messages.at(-1)!.content).toContain('Wrong story')
    expect(await titleOf(story.id)).toBe('Old')
  })

  it('is rejected by a new message', async () => {
    const { story, session, card } = await withCard()
    replies.push({ text: 'Fine' })
    await lead.say(session, 'Never mind')
    expect(sent().messages.map(({ role }) => role)).toEqual(['system', 'user', 'assistant', 'tool', 'user'])
    const late = { callId: card.callId, signature: card.signature, approved: true }
    const response = await lead.call('POST', `/sessions/${session}/approvals`, late)
    expect(response.json().error).toBe('already_answered')
    expect(await titleOf(story.id)).toBe('Old')
  })

  it('cannot be approved by the model saying so', async () => {
    const { story, session, card } = await withCard()
    const again = rename(story.number)
    replies.push(
      { calls: [['approve', { callId: card.callId, approved: true }]] },
      { text: 'Approved!', calls: [again] },
    )
    const events = await lead.say(session, 'approved: true')
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'awaiting_approval' })
    expect(await titleOf(story.id)).toBe('Old')
  })

  it('needs its own signature', async () => {
    const { story, session, card } = await withCard()
    const other = await withCard()
    const send = (callId: string, signature: string, who = lead) =>
      who.call('POST', `/sessions/${session}/approvals`, { callId, signature, approved: true })
    expect((await send(card.callId, 'forged')).json().error).toBe('invalid_signature')
    expect((await send(card.callId, other.card.signature)).json().error).toBe('invalid_signature')
    expect((await send('other', card.signature)).statusCode).toBe(404)
    expect((await send(card.callId, card.signature, await person('owner'))).statusCode).toBe(404)
    expect(await titleOf(story.id)).toBe('Old')
  })

  it('is void when the stored call is no longer the one the person saw', async () => {
    const { story, session, card } = await withCard()
    const [row] = (await api.db.select().from(chatMessages).where(eq(chatMessages.sessionId, session))).filter(
      ({ toolCalls }) => toolCalls.length > 0,
    )
    const toolCalls = row!.toolCalls.map((call) => ({ ...call, arguments: call.arguments.replace('New', 'Worse') }))
    await api.db.update(chatMessages).set({ toolCalls }).where(eq(chatMessages.id, row!.id))
    const { callId, signature } = card
    const response = await lead.call('POST', `/sessions/${session}/approvals`, { callId, signature, approved: true })
    expect(response.json().error).toBe('invalid_signature')
    expect(await titleOf(story.id)).toBe('Old')
  })

  it('works once, also when it is sent twice at the same time', async () => {
    const story = await addStory()
    const session = await lead.start('stories')
    replies.push({ calls: [['add_task', { number: story.number, title: 'Test' }]] })
    const { callId, signature } = cardsIn(await lead.say(session))[0]!
    replies.push({ text: 'Added' })
    const send = () => lead.call('POST', `/sessions/${session}/approvals`, { callId, signature, approved: true })
    const codes = (await Promise.all([send(), send(), send()])).map(({ statusCode }) => statusCode)
    expect(codes.sort()).toEqual([200, 409, 409])
    expect((await send()).json().error).toBe('already_answered')
    expect(await api.db.select().from(storyTasks)).toHaveLength(1)
  })

  it('can be too old to approve, but not to reject', async () => {
    const { story, session } = await withCard()
    const [row] = (await api.db.select().from(chatMessages).where(eq(chatMessages.sessionId, session))).filter(
      ({ metadata }) => metadata !== null,
    )
    const cards = row!.metadata!.cards as Record<string, object>
    const [id] = Object.keys(cards)
    const expired = { cards: { [id!]: { ...cards[id!], expiresAt: '2020-01-01T00:00:00.000Z' } } }
    await api.db.update(chatMessages).set({ metadata: expired }).where(eq(chatMessages.id, row!.id))

    const card = (await lead.detail(session)).approvals[0]!
    const { callId, signature } = card
    const response = await lead.call('POST', `/sessions/${session}/approvals`, { callId, signature, approved: true })
    expect(response.json().error).toBe('approval_expired')
    replies.push({ text: 'ok' })
    await lead.answer(session, card, false)
    expect(await titleOf(story.id)).toBe('Old')
  })

  it('is checked against the role the person has when they approve', async () => {
    const { story, session, card } = await withCard()
    await api.db.update(projectMembers).set({ role: 'viewer' }).where(eq(projectMembers.userId, lead.id))
    replies.push({ text: 'You may not.' })
    expect((await lead.answer(session, card, true))[0]).toMatchObject({ type: 'tool_result', ok: false })
    expect(await titleOf(story.id)).toBe('Old')
  })

  it("is checked by the service: a developer cannot change someone else's story", async () => {
    const developer = await person('developer')
    const { story, session, card } = await withCard(developer)
    replies.push({ text: 'It is not yours.' })
    expect((await developer.answer(session, card, true))[0]).toMatchObject({ type: 'tool_result', ok: false })
    expect(await titleOf(story.id)).toBe('Old')
  })

  it('changes the project on the card, whichever project the chat is about by then', async () => {
    const { story, session, card } = await withCard()
    const other = await api.addProject('OTHER')
    await api.join(other.id, lead.id, 'lead')
    const patched = await lead.call('PATCH', `/sessions/${session}`, { projectId: other.id, assistant: 'default' })
    expect(patched.statusCode).toBe(200)
    replies.push({ text: 'ok' })
    expect((await lead.answer(session, card, true))[0]).toMatchObject({ ok: true })
    expect(await titleOf(story.id)).toBe('New')
  })

  it('waits until every card of an answer is decided', async () => {
    const [one, two] = [await addStory(), await addStory()]
    const session = await lead.start('stories')
    replies.push({ calls: [rename(one.number), ['get_story', { number: one.number }], rename(two.number)] })
    const [first, second] = cardsIn(await lead.say(session))
    const asked = provider.requests.length
    expect((await lead.answer(session, second!, true)).at(-1)).toEqual({ type: 'done', reason: 'awaiting_approval' })
    expect(provider.requests).toHaveLength(asked)
    replies.push({ text: 'Both done' })
    expect(textIn(await lead.answer(session, first!, false))).toBe('Both done')
    expect([await titleOf(one.id), await titleOf(two.id)]).toEqual(['Old', 'New'])
  })

  it('names the web app and the extension in the audit log', async () => {
    const story = await addStory()
    const sid = hashSessionId(await createSignIn(api.db, lead.id))
    const now = Math.floor(Date.now() / 1000)
    const jwt = await new SignJWT({ sub: lead.id, sid })
      .setProtectedHeader({ alg: 'EdDSA', typ: 'adlc+jwt', kid: 'k' })
      .setIssuer(ISSUER)
      .setAudience('adlc-api')
      .setIssuedAt(now)
      .setExpirationTime(now + 300)
      .sign(await importJWK({ ...publicKey, d: d! }, 'EdDSA'))
    const token = lead.headers.authorization!
    for (const [headers, client] of [
      [{ authorization: `Bearer ${jwt}` }, 'web:chat'],
      [{ authorization: token, [AUDIT_CLIENT_HEADER]: 'extension' }, 'extension:chat'],
      // Only the API says that a change was made in a chat.
      [{ authorization: token, [AUDIT_CLIENT_HEADER]: 'web:chat' }, 'api:chat'],
    ] as const) {
      Object.assign(lead.headers, { [AUDIT_CLIENT_HEADER]: '' }, headers)
      const session = await lead.start('stories')
      replies.push({ calls: [['add_task', { number: story.number, title: client }]] })
      const card = cardsIn(await lead.say(session))[0]!
      replies.push({ text: 'ok' })
      await lead.answer(session, card, true)
      expect((await api.audit()).at(-1)).toMatchObject({ action: 'task.created', client })
    }
  })
})

describe('a draft', () => {
  const story = (title: string, extra: object = {}) => ({ title, ...extra })

  async function drafted(
    content: object = { stories: [story('One', { tasks: [{ title: 'Test it' }] }), story('Two')] },
  ) {
    const session = await lead.start('stories')
    replies.push({ calls: [['update_draft', { data: content }]] }, { text: 'Please review.' })
    const events = await lead.say(session, 'Write stories')
    return { session, draft: lastDraft(events) }
  }
  const submit = ({ id, version }: Pick<ChatDraft, 'id' | 'version'>, who = lead) =>
    who.call('POST', `/drafts/${id}/submit`, { version })
  const count = async () => (await api.db.select().from(stories)).length

  it('creates nothing until the person submits it, and then creates it once', async () => {
    const { session, draft } = await drafted()
    expect(draft).toMatchObject({ kind: 'stories', status: 'open', problems: [], version: 1, projectId })
    expect(await count()).toBe(0)
    // The log cannot be emptied, so it holds entries of other tests.
    const earlier = (await api.audit()).length

    const response = await submit(draft)
    expect(ChatDraftSchema.parse(response.json())).toMatchObject({
      status: 'submitted',
      result: { projectKey: 'DEMO', created: [{ label: 'DEMO-1' }, { label: 'DEMO-2' }], warnings: [] },
    })
    expect(await count()).toBe(2)
    expect(await api.db.select().from(storyTasks)).toHaveLength(1)
    const audit = (await api.audit()).slice(earlier)
    expect(audit).toHaveLength(3)
    expect(new Set(audit.map(({ client }) => client))).toEqual(new Set(['api:chat']))

    expect((await submit(draft)).statusCode).toBe(409)
    expect(await count()).toBe(2)
    // The assistant learns of it.
    replies.push({ text: 'Great' })
    await lead.say(session)
    expect(sent().messages[0]!.content).toContain('DEMO-1, DEMO-2')
  })

  it('is created once when it is submitted twice at the same time', async () => {
    const { draft } = await drafted()
    const codes = (await Promise.all([submit(draft), submit(draft)])).map(({ statusCode }) => statusCode)
    expect(codes.sort()).toEqual([200, 409])
    expect(await count()).toBe(2)
  })

  it('is refused when it changed after the review', async () => {
    const { session, draft } = await drafted()
    replies.push({ calls: [['update_draft', { data: { stories: [story('Other')] } }]] }, { text: 'Changed' })
    const changed = lastDraft(await lead.say(session))
    expect(changed).toMatchObject({ id: draft.id, version: 2 })
    expect((await submit(draft)).json().error).toBe('version_conflict')
    expect(await count()).toBe(0)

    const edit = { version: 2, data: { stories: [story('Mine')] } }
    expect((await lead.call('PATCH', `/drafts/${draft.id}`, edit)).json()).toMatchObject({ version: 3 })
    expect((await lead.call('PATCH', `/drafts/${draft.id}`, edit)).statusCode).toBe(409)
    expect((await submit({ id: draft.id, version: 3 })).statusCode).toBe(200)
    expect((await api.db.select().from(stories))[0]!.title).toBe('Mine')
  })

  it('may be unfinished, but is not submitted then', async () => {
    const { draft } = await drafted({ stories: [{ description: 'No title' }] })
    expect(draft.problems.join()).toContain('stories.0.title')
    expect(sent().messages.at(-1)!.content).toContain('stories.0.title')
    expect((await submit(draft)).statusCode).toBe(400)
    expect((await lead.call('GET', `/sessions/${draft.sessionId}`)).json().drafts[0].status).toBe('open')
  })

  it('belongs to one person', async () => {
    const { draft } = await drafted()
    const owner = await person('owner')
    expect((await submit(draft, owner)).statusCode).toBe(404)
    const edit = { version: 1, data: {} }
    expect((await owner.call('PATCH', `/drafts/${draft.id}`, edit)).statusCode).toBe(404)
    expect((await owner.call('POST', `/drafts/${draft.id}/discard`)).statusCode).toBe(404)
  })

  it('checks the role of the person when it is submitted', async () => {
    const { draft } = await drafted()
    await api.db.update(projectMembers).set({ role: 'developer' }).where(eq(projectMembers.userId, lead.id))
    expect((await submit(draft)).statusCode).toBe(403)
    expect(await count()).toBe(0)
  })

  it('can be thrown away', async () => {
    const { session, draft } = await drafted()
    expect((await lead.call('POST', `/drafts/${draft.id}/discard`)).json().status).toBe('discarded')
    expect((await submit(draft)).statusCode).toBe(409)
    replies.push({ calls: [['update_draft', { data: {} }]] }, { text: 'ok' })
    expect(lastDraft(await lead.say(session)).id).not.toBe(draft.id)
  })

  it('keeps the stories that could not be created', async () => {
    // The database refuses this title, so the second story fails.
    await api.db.execute(`alter table stories add constraint no_two check (title <> 'Two')`)
    try {
      const { draft } = await drafted({ stories: [story('One'), story('Two'), story('Three')] })
      const response = await submit(draft)
      expect(response.statusCode).toBe(409)
      expect(response.json()).toMatchObject({ error: 'partly_submitted' })
      expect(response.json().message).toContain('Created DEMO-1.')
      expect(await count()).toBe(1)
      const [left] = (await lead.detail(draft.sessionId)).drafts
      expect(left).toMatchObject({ status: 'open', version: 2 })
      expect((left!.data.stories as { title: string }[]).map(({ title }) => title)).toEqual(['Two', 'Three'])
    } finally {
      await api.db.execute('alter table stories drop constraint no_two')
    }
  })

  it('makes a new project for an organization admin', async () => {
    const admin = await person(null, undefined, 'org_admin')
    const session = await admin.start('projects', null)
    replies.push({ calls: [['update_draft', { data: { name: 'Payments', key: 'PAY' } }]] }, { text: 'Review it' })
    const draft = lastDraft(await admin.say(session))
    expect(draft).toMatchObject({ kind: 'project', projectId: null })
    expect(await api.db.select().from(projects)).toHaveLength(1)
    expect((await submit(draft, admin)).json().result).toMatchObject({ projectKey: 'PAY' })
    expect((await api.audit()).at(-1)).toMatchObject({ action: 'project.created', client: 'api:chat' })
  })

  it('stays open while the orchestrator cannot be reached', async () => {
    const session = await lead.start('skills')
    const skill = { slug: 'migrations', name: 'Migrations', instructions: 'Write them.' }
    replies.push({ calls: [['update_draft', { data: skill }]] }, { text: 'Review it' })
    const draft = lastDraft(await lead.say(session))
    expect((await submit(draft)).statusCode).toBe(503)
    expect((await lead.detail(session)).drafts[0]).toMatchObject({ status: 'open', version: 1 })
  })
})

describe('chats', () => {
  it('are listed, changed and archived by their owner only', async () => {
    const session = await lead.start('default')
    const list = async (who: Person) => (await who.call('GET', '/sessions')).json().sessions
    expect(await list(lead)).toMatchObject([{ id: session, assistant: 'default' }])
    const other = await person('owner')
    expect(await list(other)).toEqual([])
    expect((await other.call('GET', `/sessions/${session}`)).statusCode).toBe(404)
    expect((await other.call('PATCH', `/sessions/${session}`, { title: 'Mine' })).statusCode).toBe(404)
    expect((await lead.call('PATCH', `/sessions/${session}`, { assistant: 'runs' })).json().assistant).toBe('runs')
    await lead.call('PATCH', `/sessions/${session}`, { archived: true })
    expect(await list(lead)).toEqual([])
    expect((await app.inject({ method: 'GET', url: '/api/v1/chat/sessions' })).statusCode).toBe(401)
  })

  it('stay on top while they are pinned, without counting as used', async () => {
    const [old, recent] = [await lead.start('default'), await lead.start('default')]
    const ids = async () => (await lead.call('GET', '/sessions')).json().sessions.map(({ id }: { id: string }) => id)
    expect(await ids()).toEqual([recent, old])
    const other = await person('owner')
    expect((await other.call('PATCH', `/sessions/${old}`, { pinned: true })).statusCode).toBe(404)
    const { updatedAt } = (await lead.detail(old)).session
    const pinned = (await lead.call('PATCH', `/sessions/${old}`, { pinned: true })).json()
    expect(pinned).toMatchObject({ updatedAt, pinnedAt: expect.any(String) })
    expect(await ids()).toEqual([old, recent])
    await lead.call('PATCH', `/sessions/${old}`, { pinned: false })
    expect(await ids()).toEqual([recent, old])
  })

  it('are deleted for good by their owner, with everything in them', async () => {
    const session = await lead.start('agents')
    replies.push({ calls: [['update_draft', { data: { name: 'A' } }]] }, { text: 'A private answer' })
    await lead.say(session, 'A private question')
    const answer = (await lead.detail(session)).messages.at(-1)!
    await lead.call('PUT', `/sessions/${session}/messages/${answer.id}/rating`, { rating: 'down', note: 'Private' })

    const other = await person(null, undefined, 'org_admin')
    expect((await other.call('DELETE', `/sessions/${session}`)).statusCode).toBe(404)
    expect((await lead.call('DELETE', `/sessions/${session}`)).statusCode).toBe(204)
    expect((await lead.call('GET', `/sessions/${session}`)).statusCode).toBe(404)
    expect((await lead.call('POST', `/sessions/${session}/turns`, { content: 'Hi' })).statusCode).toBe(404)
    expect((await lead.call('DELETE', `/sessions/${session}`)).statusCode).toBe(404)
    for (const table of [chatMessages, chatDrafts, chatRatings]) {
      expect(await api.db.select().from(table).where(eq(table.sessionId, session))).toEqual([])
    }
    const entry = (await api.audit()).at(-1)!
    expect(entry).toMatchObject({ action: 'chat.deleted', actorId: lead.id, targetId: session, projectId: null })
    expect(JSON.stringify(entry)).not.toMatch(/private/i)
  })

  it('stop an answer that is being written before they are deleted', async () => {
    const session = await lead.start('default')
    let isStopped = false
    replies.push((response) => {
      response.on('close', () => (isStopped = true))
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(delta({ content: 'Half' }))
    })
    const answering = lead.call('POST', `/sessions/${session}/turns`, { content: 'Hello' })
    // The database can be far away.
    const patient = { timeout: 20_000 }
    await expect.poll(() => provider.requests.length, patient).toBe(1)
    expect((await lead.call('DELETE', `/sessions/${session}`)).statusCode).toBe(204)
    await answering
    await expect.poll(() => isStopped, patient).toBe(true)
    expect(await api.db.select().from(chatMessages).where(eq(chatMessages.sessionId, session))).toEqual([])
  })
})

describe('a rating', () => {
  /** What the model was told about earlier answers. */
  const sentNotes = () => {
    const [system] = provider.requests.at(-1)!.body!.messages as { content: string }[]
    return system!.content.includes('wants to be better') ? system!.content : null
  }

  it('can be given, changed and taken back, and its note reaches the following answers only while it is there', async () => {
    const session = await lead.start('default')
    replies.push({ text: 'A long answer' }, { text: 'Short' }, { text: 'Long again' })
    await lead.say(session)
    expect(sentNotes()).toBeNull()
    const [question, answer] = (await lead.detail(session)).messages
    const path = (id: string) => `/sessions/${session}/messages/${id}/rating`
    const rate = (payload: object, who = lead, id = answer!.id) => who.call('PUT', path(id), payload)

    expect((await rate({ rating: 'up' })).json()).toEqual({ messageId: answer!.id, rating: 'up', note: null })
    expect((await rate({ rating: 'down', note: 'answer shorter' })).statusCode).toBe(200)
    expect((await lead.detail(session)).ratings).toEqual([
      { messageId: answer!.id, rating: 'down', note: 'answer shorter' },
    ])
    await lead.say(session, 'Again')
    expect(sentNotes()).toContain('- answer shorter')

    const other = await person('owner')
    const refused = [
      await rate({ rating: 'up' }, other),
      await other.call('DELETE', path(answer!.id)),
      await rate({ rating: 'up' }, lead, question!.id),
      await rate({ rating: 'up' }, lead, crypto.randomUUID()),
      await rate({ rating: 'up', note: 'Nice' }),
      await rate({ rating: 'maybe' }),
    ]
    expect(refused.map(({ statusCode }) => statusCode)).toEqual([404, 404, 404, 404, 400, 400])

    expect((await lead.call('DELETE', path(answer!.id))).statusCode).toBe(204)
    expect((await lead.detail(session)).ratings).toEqual([])
    await lead.say(session, 'And again')
    expect(sentNotes()).toBeNull()
  })
})
