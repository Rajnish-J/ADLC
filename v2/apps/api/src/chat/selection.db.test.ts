// Which tools an answer gets when there are many, over HTTP, against a fake AI provider and a fake MCP server.
import {
  ChatSessionDetailSchema,
  ChatStreamEventSchema,
  type ApprovalCard,
  type ChatSelection,
  type ChatStreamEvent,
} from '@adlc/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { sendJson, sendStream, startFakeProvider } from '../ai/fakeProvider.js'
import { disabledTools, mcpServers, organizations } from '../db/schema.js'
import { startFakeMcp } from '../mcp/fakeMcpServer.js'
import { CredentialCipher } from '../repos/cipher.js'

interface Reply {
  text?: string
  calls?: [name: string, args: object][]
  /** The provider refuses the request with this. */
  refuses?: string
}
interface Sent {
  messages: { role: string; content: string }[]
  tools?: { function: { name: string; description: string } }[]
}

let api: Awaited<ReturnType<typeof openTestApi>>
let provider: Awaited<ReturnType<typeof startFakeProvider>>
let mcp: Awaited<ReturnType<typeof startFakeMcp>>
let projectId: string
/** What the assistant answers, and what the model that picks the tools answers. */
let replies: Reply[]
let picks: (string | null)[]
let calls = 0

beforeAll(async () => {
  ;[provider, mcp] = await Promise.all([startFakeProvider(), startFakeMcp()])
  const ai = { baseUrl: provider.url, apiKey: 'key', chatModel: 'm', embeddingModel: null, contextWindow: 128_000 }
  const cipher = new CredentialCipher(Buffer.alloc(32, 7).toString('base64'))
  api = await openTestApi({ ai, cipher, allowPrivateMcp: true })
})
afterAll(async () => {
  await Promise.all([api?.close(), provider?.close(), mcp?.close()])
})

const isPicking = ({ messages }: Sent) => messages[0]!.content.startsWith('You pick tools')
const requests = () =>
  provider.requests.flatMap(({ method, body }) => (method === 'POST' ? [body as never as Sent] : []))
const pickings = () => requests().filter(isPicking)
const answers = () => requests().filter((request) => !isPicking(request))
const toolsIn = (request: Sent | undefined) => (request?.tools ?? []).map((tool) => tool.function.name)
const remoteIn = (request: Sent | undefined) => toolsIn(request).filter((name) => name.startsWith('mcp__'))

beforeEach(async () => {
  await api.reset()
  await api.db.delete(mcpServers)
  await api.db.delete(disabledTools)
  mcp.reset()
  // Nothing in a name or description is a word of the messages below, unless a test means it.
  mcp.tools = [
    { name: 'read_note', description: 'Reads a note.', annotations: { readOnlyHint: true } },
    { name: 'write_note', description: 'Writes a note.' },
    ...Array.from({ length: 30 }, (_, i) => ({
      ...{ name: `part_${i}`, description: `Part number ${i}.`, annotations: { readOnlyHint: true } },
    })),
  ]
  projectId = (await api.addProject('DEMO')).id
  provider.requests.length = 0
  replies = []
  picks = []
  provider.answer(async (request, response) => {
    if (request.method === 'GET') return sendJson(response, 200, { data: [{ id: 'm' }] })
    const picking = isPicking(request.body as never)
    const pick = picking ? picks.shift() : undefined
    if (picking && typeof pick !== 'string') return sendJson(response, 500, {})
    const reply = picking ? { text: pick! } : (replies.shift() ?? { text: 'Done.' })
    const { text = '', calls: wanted = [], refuses } = reply as Reply
    if (refuses) return sendJson(response, 400, { error: { message: refuses, code: 'tool_use_failed' } })
    const delta = (value: object, finish: string | null = null) =>
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: value, finish_reason: finish }] })}\n\n`
    const usage = picking ? { prompt_tokens: 700, completion_tokens: 30 } : { prompt_tokens: 50, completion_tokens: 5 }
    await sendStream(response, [
      ...(text ? [delta({ content: text })] : []),
      ...wanted.map(([name, args], index) =>
        delta({
          tool_calls: [{ index, id: `id_${++calls}`, function: { name, arguments: JSON.stringify(args) } }],
        }),
      ),
      delta({}, wanted.length > 0 ? 'tool_calls' : 'stop'),
      `data: ${JSON.stringify({ choices: [], usage })}\n\n`,
      'data: [DONE]\n\n',
    ])
  })
})

async function addServer(name = 'Notes') {
  const [organization] = await api.db.select().from(organizations)
  const foundTools = mcp.tools.map((tool) => ({
    ...{ name: tool.name, title: null, description: tool.description ?? '' },
    readOnly: tool.annotations?.readOnlyHint ?? false,
  }))
  const row = { orgId: organization!.id, name, slug: name.toLowerCase(), url: mcp.url, foundTools } as const
  const [added] = await api.db
    .insert(mcpServers)
    .values({ ...row, transport: 'http', testedAt: new Date() })
    .returning()
  return { kind: 'mcp', id: added!.id } as const
}

async function chat(input: object = {}) {
  const { call } = await api.person('developer', projectId)
  const created = await call('POST', '/chat/sessions', { projectId, ...input })
  expect(created.statusCode, created.body).toBe(201)
  const path = `/chat/sessions/${created.json().id as string}`
  const stream = async (to: string, body: object) => {
    const response = await call('POST', `${path}/${to}`, body)
    expect(response.statusCode, response.body).toBe(200)
    return [...response.body.matchAll(/^data: (.+)$/gm)].map(([, data]) =>
      ChatStreamEventSchema.parse(JSON.parse(data!)),
    )
  }
  return {
    say: (content: string) => stream('turns', { content }),
    answer: ({ callId, signature }: ApprovalCard, approved: boolean) =>
      stream('approvals', { callId, signature, approved }),
    change: (body: object) => call('PATCH', path, body),
    detail: async () => ChatSessionDetailSchema.parse((await call('GET', path)).json()),
  }
}

const selectionIn = (events: ChatStreamEvent[]): ChatSelection | undefined =>
  events.flatMap((event) => (event.type === 'selection' ? [event.selection] : []))[0]
const cardsIn = (events: ChatStreamEvent[]) =>
  events.flatMap((event) => (event.type === 'approval_required' ? [event.card] : []))
const errorsIn = (events: ChatStreamEvent[]) => events.filter(({ type }) => type === 'error')
const pick = (...names: string[]) => JSON.stringify({ tools: names, reason: 'It reads notes.' })
const UNCLEAR = 'What did we agree on?'

describe('a chat with many tools', () => {
  it('offers what the message needs, and counts what the picking took', async () => {
    const { say, detail } = await chat({ attachments: [await addServer()] })
    picks = [pick('mcp__notes__read_note')]
    const events = await say(UNCLEAR)
    expect(selectionIn(events)).toMatchObject({ by: 'model', reason: 'It reads notes.' })
    expect(remoteIn(answers()[0])).toEqual(['mcp__notes__read_note'])
    // What every chat has is there as well.
    expect(toolsIn(answers()[0])).toEqual(expect.arrayContaining(['remember', 'propose_attachment', 'request_tools']))
    expect(toolsIn(answers()[0])).not.toContain('list_stories')
    const { messages } = await detail()
    expect(messages.at(-1)!.metadata).toMatchObject({
      selection: { usage: { model: 'm', promptTokens: 700, completionTokens: 30 } },
      usage: { promptTokens: 50, completionTokens: 5 },
    })
  })

  it('asks no model when the words are clear', async () => {
    const { say } = await chat({ attachments: [await addServer()] })
    const events = await say('Write a note')
    expect(selectionIn(events)).toMatchObject({ by: 'words' })
    expect(remoteIn(answers()[0])).toContain('mcp__notes__write_note')
    expect(pickings()).toHaveLength(0)
  })

  it('offers everything when the picking fails, and the answer goes on', async () => {
    const { say } = await chat({ attachments: [await addServer()] })
    picks = [null]
    const events = await say(UNCLEAR)
    expect(selectionIn(events)).toMatchObject({ by: 'none', picked: [] })
    expect(remoteIn(answers()[0])).toHaveLength(32)
    expect(toolsIn(answers()[0])).not.toContain('request_tools')
    expect(errorsIn(events)).toEqual([])
  })

  it('never offers a tool that the mode, the switches or the person do not allow', async () => {
    const attachments = [await addServer()]
    const [organization] = await api.db.select().from(organizations)
    const off = { orgId: organization!.id, serverId: attachments[0]!.id, tool: 'read_note' }
    await api.db.insert(disabledTools).values(off)
    const { say, change } = await chat({ attachments })
    // A developer cannot do the second, and the third does not exist.
    picks = [pick('mcp__notes__read_note', 'archive_project', 'mcp__notes__burn', 'mcp__notes__part_1')]
    await say(UNCLEAR)
    expect(remoteIn(answers()[0])).toEqual(['mcp__notes__part_1'])
    expect(toolsIn(answers()[0])).not.toContain('archive_project')
    replies = [{ calls: [['request_tools', { names: ['mcp__notes__read_note', 'archive_project'] }]] }, {}]
    picks = [pick('mcp__notes__part_1')]
    await say(UNCLEAR)
    expect(remoteIn(answers().at(-1))).toEqual(['mcp__notes__part_1'])
    await change({ mode: 'chat' })
    await say(UNCLEAR)
    expect(toolsIn(answers().at(-1))).toEqual([])
    expect(pickings()).toHaveLength(2)
  })

  it('always offers a tool that is attached by itself', async () => {
    const server = await addServer()
    const { say } = await chat({ attachments: [server, { kind: 'tool', id: 'mcp__notes__part_7' }] })
    picks = [pick('mcp__notes__read_note')]
    await say(UNCLEAR)
    expect(remoteIn(answers()[0])).toEqual(['mcp__notes__read_note', 'mcp__notes__part_7'])
  })

  it('gives the model a tool that it asks for, also without an approval of its own', async () => {
    const { say, change } = await chat({ attachments: [await addServer()] })
    picks = [pick('mcp__notes__read_note'), pick()]
    replies = [
      { calls: [['request_tools', { names: ['mcp__notes__part_3', 'nothing'] }]] },
      { calls: [['mcp__notes__part_3', {}]] },
      { text: 'Done.' },
    ]
    const events = await say(UNCLEAR)
    expect(answers()[0]!.tools!.at(-1)!.function.description).toContain('mcp__notes__part_3')
    expect(remoteIn(answers()[1])).toEqual(['mcp__notes__read_note', 'mcp__notes__part_3'])
    const results = events.flatMap((event) => (event.type === 'tool_result' ? [event] : []))
    expect(results.map(({ ok }) => ok)).toEqual([true, true])
    expect(results[0]!.content).toContain('"unknown":["nothing"]')
    // Picked once for the whole answer.
    expect(pickings()).toHaveLength(1)

    await change({ mode: 'ask' })
    replies = [{ calls: [['request_tools', { names: ['mcp__notes__part_9'] }]] }, {}]
    expect(cardsIn(await say(UNCLEAR))).toEqual([])
    // It keeps what it used a moment ago.
    expect(remoteIn(answers().at(-1))).toEqual(['mcp__notes__part_3', 'mcp__notes__part_9'])
  })

  it('says what to do when the model calls a tool that was left out', async () => {
    const { say } = await chat({ attachments: [await addServer()] })
    picks = [pick('mcp__notes__read_note')]
    replies = [{ calls: [['mcp__notes__part_3', {}]] }, { calls: [['mcp__notes__part_3', {}]] }, {}]
    const events = await say(UNCLEAR)
    const results = events.flatMap((event) => (event.type === 'tool_result' ? [event] : []))
    expect(results.map(({ ok }) => ok)).toEqual([false, true])
    expect(results[0]!.content).toContain('You have it now')
  })

  it('keeps what was picked after a card was answered', async () => {
    const { say, answer } = await chat({ attachments: [await addServer()] })
    picks = [pick('mcp__notes__write_note')]
    replies = [{ calls: [['mcp__notes__write_note', { text: 'x' }]] }, {}]
    const [card] = cardsIn(await say(UNCLEAR))
    const events = await answer(card!, true)
    expect(selectionIn(events)).toBeUndefined()
    expect(remoteIn(answers().at(-1))).toEqual(['mcp__notes__write_note'])
    expect(pickings()).toHaveLength(1)
  })

  it('can be switched off', async () => {
    const { say, change, detail } = await chat({ attachments: [await addServer()], selectTools: false })
    expect(selectionIn(await say(UNCLEAR))).toBeUndefined()
    expect(remoteIn(answers()[0])).toHaveLength(32)
    expect(pickings()).toHaveLength(0)
    expect((await change({ selectTools: true })).json()).toMatchObject({ selectTools: true })
    expect((await detail()).session.selectTools).toBe(true)
  })
})

describe('a server that is not attached', () => {
  it('is used only after a yes, which counts for this chat', async () => {
    await addServer()
    const { say, answer, detail } = await chat()
    const events = await say('Write a note with Notes')
    // With few tools nothing is picked, and the words alone name the server.
    expect(selectionIn(events)).toBeUndefined()
    expect(requests()).toHaveLength(0)
    const [card] = cardsIn(events)
    expect(card).toMatchObject({ tool: 'propose_attachment', label: 'Attach the MCP server Notes to this chat' })
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'awaiting_approval' })
    expect(mcp.seen).toHaveLength(0)

    const after = await answer(card!, true)
    expect(cardsIn(after)).toEqual([])
    expect(remoteIn(answers()[0])).toContain('mcp__notes__write_note')
    expect((await detail()).session.attachments).toMatchObject([{ kind: 'mcp', name: 'Notes' }])
    const other = await chat()
    expect((await other.detail()).session.attachments).toEqual([])
  })

  it('is not asked about again after a no', async () => {
    const { id } = await addServer()
    const { say, answer, detail } = await chat()
    const [card] = cardsIn(await say('Write a note with Notes'))
    replies = [{ calls: [['propose_attachment', { kind: 'mcp', id, reason: 'It has notes.' }]] }, {}]
    const after = await answer(card!, false)
    // The assistant cannot ask again either.
    expect(cardsIn(after)).toEqual([])
    expect(after).toContainEqual(
      expect.objectContaining({ type: 'tool_result', tool: 'propose_attachment', ok: false }),
    )
    expect(cardsIn(await say('Write a note with Notes'))).toEqual([])
    expect(remoteIn(answers().at(-1))).toEqual([])
    expect((await detail()).session.attachments).toEqual([])
    const other = await chat()
    expect(cardsIn(await other.say('Write a note with Notes'))).toHaveLength(1)
  })

  it('is also asked about when a model finds that it is needed', async () => {
    const attached = await addServer()
    const all = mcp.tools
    mcp.tools = [{ name: 'forecast', description: 'Tells what the sky will do.' }]
    await addServer('Weather')
    mcp.tools = all
    const { say, answer } = await chat({ attachments: [attached] })
    picks = [pick('mcp__weather__forecast'), pick('mcp__notes__part_1')]
    const events = await say('Do I need an umbrella?')
    expect(pickings()[0]!.messages[1]!.content).toContain('mcp__weather__forecast (ASK)')
    const [card] = cardsIn(events)
    expect(card!.label).toContain('Weather')
    expect(answers()).toHaveLength(0)
    await answer(card!, false)
    // Without it there is another choice, in which it no longer is.
    expect(pickings()[1]!.messages[1]!.content).not.toContain('weather')
    expect(answers()).toHaveLength(1)
  })
})

describe('a call that the provider refuses', () => {
  const unknown = (tool: string) => `attempted to call tool '${tool}' which was not in request.tools`

  it('is corrected once, with the tool that was missing', async () => {
    const { say } = await chat({ attachments: [await addServer()] })
    picks = [pick('mcp__notes__read_note')]
    replies = [{ refuses: unknown('mcp__notes__part_3') }, { text: 'Now it works.' }]
    const events = await say(UNCLEAR)
    expect(errorsIn(events)).toEqual([])
    expect(events).toContainEqual({ type: 'text', text: 'Now it works.' })
    expect(remoteIn(answers()[0])).toEqual(['mcp__notes__read_note'])
    expect(remoteIn(answers()[1])).toEqual(['mcp__notes__read_note', 'mcp__notes__part_3'])
    expect(answers()[1]!.messages[0]!.content).toContain('Your last call of mcp__notes__part_3 did not run')
  })

  it('fails the second time, and for a tool that does not exist its name is not repeated', async () => {
    const { say } = await chat()
    replies = [{ refuses: unknown('burn_it') }, { refuses: unknown('burn_it') }, { text: 'Too late.' }]
    expect(errorsIn(await say('Hello'))).toMatchObject([{ error: 'ai_rejected' }])
    expect(answers()).toHaveLength(2)
    expect(answers()[1]!.messages[0]!.content).toContain('Your last call did not run')
    expect(answers()[1]!.messages[0]!.content).not.toContain('burn_it')
  })
})
