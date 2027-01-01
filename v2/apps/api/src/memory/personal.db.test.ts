// What assistants remember for one person: who sees it, what the model gets, and what goes when its owner or chat goes.
import { ChatSessionDetailSchema, MAX_PERSONAL_MEMORIES, PersonalMemoryListSchema } from '@adlc/contracts'
import { count, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { sendStream, startFakeProvider } from '../ai/fakeProvider.js'
import { chatSessions, memoryItems, personalMemories, users } from '../db/schema.js'

let api: Awaited<ReturnType<typeof openTestApi>>
let provider: Awaited<ReturnType<typeof startFakeProvider>>
type Person = Awaited<ReturnType<typeof api.person>>
let owner: Person
let projectId: string
let otherProjectId: string
/** What the model does next: calls one tool, or answers with text when there is nothing left. */
let replies: [name: string, args: object][]
let calls = 0

const MISSING = '00000000-0000-4000-8000-000000000000'
const chunk = (delta: object, finish: string | null = null) =>
  `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`

beforeAll(async () => {
  provider = await startFakeProvider()
  api = await openTestApi({
    ai: { baseUrl: provider.url, apiKey: 'k', chatModel: 'chat', embeddingModel: null, contextWindow: null },
  })
  provider.answer((_request, response) => {
    const next = replies.shift()
    const call = next && {
      index: 0,
      id: `call_${++calls}`,
      function: { name: next[0], arguments: JSON.stringify(next[1]) },
    }
    return sendStream(response, [
      chunk(call ? { tool_calls: [call] } : { content: 'Fine.' }),
      chunk({}, call ? 'tool_calls' : 'stop'),
      'data: [DONE]\n\n',
    ])
  })
})
afterAll(async () => {
  await api?.close()
  await provider?.close()
})

beforeEach(async () => {
  await api.reset()
  provider.requests.length = 0
  replies = []
  projectId = (await api.addProject('DEMO')).id
  otherProjectId = (await api.addProject('OTHER')).id
  owner = await api.person('developer', projectId)
  await api.join(otherProjectId, owner.id, 'viewer')
})

async function start(who = owner, about: string | null = projectId, title = 'A chat') {
  const response = await who.call('POST', '/chat/sessions', { projectId: about, title })
  return response.json().id as string
}
/** Says something, and gives the results of the tools that ran. */
async function say(session: string, who = owner, content = 'Hello') {
  const { body, statusCode } = await who.call('POST', `/chat/sessions/${session}/turns`, { content })
  expect(statusCode, body).toBe(200)
  return body
    .split('\n\n')
    .filter((block) => block.startsWith('data: '))
    .map((block) => JSON.parse(block.slice(6)))
    .filter(({ type }) => type === 'tool_result')
    .map(({ content: result }) => JSON.parse(result))
}
const systemMessage = () => (provider.requests.at(-1)!.body!.messages as { content: string }[])[0]!.content
const listOf = async (who = owner) => PersonalMemoryListSchema.parse((await who.call('GET', '/me/memory')).json()).items
const write = async (text: string, more: object = {}, who = owner) =>
  (await who.call('POST', '/me/memory', { text, ...more })).json()

describe('what is remembered', () => {
  it('reaches the chats it is for, and can be undone', async () => {
    const [here, elsewhere] = [await start(), await start(owner, null)]
    replies = [
      ['remember', { level: 'personal', text: 'Likes short answers' }],
      ['remember', { level: 'conversation', text: 'We chose option B' }],
    ]
    const [first, second] = await say(here)
    expect(first).toMatchObject({
      ok: true,
      result: { remembered: { level: 'personal', text: 'Likes short answers' } },
    })
    expect(second).toMatchObject({ ok: true, result: { remembered: { level: 'conversation' } } })
    expect(systemMessage()).toContain('- Likes short answers')
    expect(systemMessage()).toContain('- We chose option B')

    await say(elsewhere)
    expect(systemMessage()).toContain('- Likes short answers')
    expect(systemMessage()).not.toContain('option B')

    const { remembered } = ChatSessionDetailSchema.parse((await owner.call('GET', `/chat/sessions/${here}`)).json())
    expect(remembered.map(({ text }) => text).sort()).toEqual(['Likes short answers', 'We chose option B'])
    expect(remembered[0]).toMatchObject({ source: 'chat', chat: { id: here, title: 'A chat' } })
    for (const { id } of remembered) expect((await owner.call('DELETE', `/me/memory/${id}`)).statusCode).toBe(204)
    await say(here)
    expect(systemMessage()).not.toContain('## Memory')
  })

  it('is kept once, never holds a secret, and has an end', async () => {
    const session = await start()
    await write('Likes short answers')
    replies = [
      ['remember', { level: 'personal', text: 'likes short ANSWERS' }],
      ['remember', { level: 'personal', text: 'The password: hunter22hunter22' }],
      ['remember', { level: 'project', text: 'We use tabs' }],
    ]
    const [again, secret, project] = await say(session)
    expect(again).toEqual({ ok: true, result: { alreadyRemembered: 'Likes short answers' } })
    expect(secret).toMatchObject({ ok: false, error: expect.stringContaining('never remembered') })
    expect(project.ok).toBe(false)
    expect((await owner.call('POST', '/me/memory', { text: 'token=abcdefgh12345678' })).statusCode).toBe(400)
    expect((await owner.call('POST', '/me/memory', { text: 'nul \0' })).statusCode).toBe(400)
    expect(await listOf()).toHaveLength(1)
    expect(await api.db.select().from(memoryItems)).toEqual([])

    const { orgId } = (await api.db.select().from(personalMemories))[0]!
    const rows = Array.from({ length: MAX_PERSONAL_MEMORIES - 1 }, (_, i) => ({ text: `Fact ${i}` }))
    await api.db
      .insert(personalMemories)
      .values(rows.map((row) => ({ ...row, orgId, userId: owner.id, source: 'manual' as const })))
    expect((await owner.call('POST', '/me/memory', { text: 'One more' })).json().error).toBe('memory_full')
  })

  it('comes with what the team pinned, and only with what was accepted', async () => {
    await api.db.insert(memoryItems).values([
      { projectId, scope: 'project', title: 'Use tabs', content: 'Everywhere', pinned: true },
      { projectId, scope: 'project', title: 'Not decided', pinned: true, status: 'proposed' },
      { projectId, scope: 'project', title: 'Not pinned' },
      { projectId: otherProjectId, scope: 'project', title: 'Use spaces', pinned: true },
    ])
    await say(await start())
    expect(systemMessage()).toContain('- Use tabs: Everywhere')
    for (const absent of ['Not decided', 'Not pinned', 'Use spaces']) expect(systemMessage()).not.toContain(absent)
    await say(await start(owner, null))
    expect(systemMessage()).not.toContain('Use tabs')
  })

  it('puts pinned items first, which does not make them newer', async () => {
    const old = await write('Old')
    await write('New')
    expect((await listOf()).map(({ text }) => text)).toEqual(['New', 'Old'])
    const pinned = (await owner.call('PATCH', `/me/memory/${old.id}`, { pinned: true })).json()
    expect(pinned).toMatchObject({ pinned: true, updatedAt: old.updatedAt })
    expect((await listOf()).map(({ text }) => text)).toEqual(['Old', 'New'])
    await owner.call('PATCH', `/me/memory/${old.id}`, { pinned: false })
    await owner.call('PATCH', `/me/memory/${old.id}`, { text: 'Old, but changed' })
    expect((await listOf()).map(({ text }) => text)).toEqual(['Old, but changed', 'New'])
    expect((await owner.call('PATCH', `/me/memory/${old.id}`, {})).statusCode).toBe(400)
  })
})

describe('who sees it', () => {
  it('is its owner only, whatever the role of someone else', async () => {
    const session = await start()
    replies = [['remember', { level: 'conversation', text: 'Zebra in this chat' }]]
    await say(session)
    const { id } = await write('Zebra for all chats')
    const everyone = [
      await api.person('owner', projectId),
      await api.person('lead', projectId),
      await api.person(null, undefined, 'org_admin'),
      await api.person('developer', projectId),
    ]
    for (const other of everyone) {
      expect(await listOf(other)).toEqual([])
      const refused = [
        await other.call('PATCH', `/me/memory/${id}`, { text: 'Mine' }),
        await other.call('DELETE', `/me/memory/${id}`),
        await other.call('GET', `/chat/sessions/${session}`),
        await owner.call('DELETE', `/me/memory/${MISSING}`),
        await owner.call('DELETE', '/me/memory/nothing'),
      ]
      expect(refused.map(({ statusCode }) => statusCode)).toEqual([404, 404, 404, 404, 404])
      const answers = [
        await other.call('GET', '/projects/DEMO/memory'),
        await other.call('GET', '/projects/DEMO/memory/search?q=zebra'),
        await other.call('GET', '/projects/DEMO/activity'),
      ]
      for (const { body } of answers) expect(body).not.toMatch(/zebra/i)
      await say(await start(other), other)
      expect(systemMessage()).not.toMatch(/zebra/i)
    }
    // Not even its owner finds it in the memory of the project.
    expect((await owner.call('GET', '/projects/DEMO/memory/search?q=zebra')).json().results).toEqual([])
    expect(await listOf()).toHaveLength(2)
    expect(JSON.stringify(await api.audit())).not.toMatch(/zebra/i)
  })

  it('goes with its chat, or with its person', async () => {
    const session = await start()
    replies = [
      ['remember', { level: 'personal', text: 'For all' }],
      ['remember', { level: 'conversation', text: 'For one' }],
    ]
    await say(session)
    expect((await owner.call('DELETE', `/chat/sessions/${session}`)).statusCode).toBe(204)
    expect(await listOf()).toMatchObject([{ text: 'For all', chat: null, source: 'chat' }])
    await api.db.delete(users).where(eq(users.id, owner.id))
    expect(await api.db.select({ count: count() }).from(personalMemories)).toEqual([{ count: 0 }])
  })
})

describe('the other chats', () => {
  it('are those of the same person in the same project', async () => {
    const other = await api.person('developer', projectId)
    const [sibling, foreign, elsewhere] = [
      await start(owner, projectId, 'Payments'),
      await start(other, projectId, 'Secret plans'),
      await start(owner, otherProjectId, 'Another project'),
    ]
    await say(sibling, owner, 'We retry three times')
    await say(foreign, other, 'Not for you')
    await say(elsewhere, owner, 'Not here')
    const session = await start()
    replies = [
      ['list_my_chats', {}],
      ...[sibling, foreign, elsewhere, session].map((id): [string, object] => ['read_my_chat', { id }]),
    ]
    const [list, read, ...refused] = await say(session)
    expect(list.result).toMatchObject([{ id: sibling, title: 'Payments' }])
    expect(list.result).toHaveLength(1)
    expect(read.result).toEqual({
      title: 'Payments',
      leftOut: 0,
      messages: [
        { role: 'user', text: 'We retry three times' },
        { role: 'assistant', text: 'Fine.' },
      ],
    })
    expect(refused.map(({ ok }) => ok)).toEqual([false, false, false])
  })

  it('leave out what was said about another project before a chat moved', async () => {
    const moved = await start(owner, otherProjectId, 'Moved')
    await say(moved, owner, 'About the other project')
    await owner.call('PATCH', `/chat/sessions/${moved}`, { projectId })
    await say(moved, owner, 'About this project')
    replies = [['read_my_chat', { id: moved }]]
    const [read] = await say(await start())
    expect(read.result.messages.map(({ text }: { text: string }) => text)).toEqual(['About this project', 'Fine.'])
  })

  it('need a project, and keep the newest messages of a long chat', async () => {
    replies = [['list_my_chats', {}]]
    expect((await say(await start(owner, null)))[0]).toMatchObject({ ok: false })
    const long = await start(owner, projectId, 'Long')
    for (let i = 1; i <= 12; i++) await say(long, owner, `${i} ${'x'.repeat(3_000)}`)
    replies = [['read_my_chat', { id: long }]]
    const [read] = await say(await start())
    expect(read.result.leftOut).toBeGreaterThan(0)
    expect(read.result.messages.at(-2).text).toMatch(/^12 x+\.\.\.$/)
    expect(await api.db.select().from(chatSessions).where(eq(chatSessions.id, long))).toHaveLength(1)
  })
})
