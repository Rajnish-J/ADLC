// The insights into memory over HTTP: what they count, where an item came from, and that the preview is what a chat gets.
import { MemoryInsightsSchema, MemoryPreviewSchema, type ContextPiece, type PersonalMemoryLevel } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { sendStream, startFakeProvider } from '../ai/fakeProvider.js'
import { QUICK_FIX } from '../db/catalog.js'
import {
  chatSessions,
  contextPackages,
  debugSessions,
  memoryItems,
  personalMemories,
  runs,
  stories,
  users,
} from '../db/schema.js'

type Api = Awaited<ReturnType<typeof openTestApi>>
type Person = Awaited<ReturnType<Api['person']>>

let api: Api
let provider: Awaited<ReturnType<typeof startFakeProvider>>
let projectId: string
let me: Person
let other: Person

beforeAll(async () => {
  provider = await startFakeProvider()
  const ai = { baseUrl: provider.url, apiKey: 'key', chatModel: 'm', embeddingModel: null, contextWindow: null }
  api = await openTestApi({ ai })
})
afterAll(async () => {
  await Promise.all([api?.close(), provider?.close()])
})
beforeEach(async () => {
  await api.reset()
  provider.requests.length = 0
  provider.answer((_request, response) =>
    sendStream(response, [
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'Ok.' }, finish_reason: 'stop' }] })}\n\n`,
      'data: [DONE]\n\n',
    ]),
  )
  projectId = (await api.addProject('DEMO')).id
  ;[me, other] = await Promise.all([api.person('developer', projectId), api.person('lead', projectId)])
})

const insights = async (query = '', { call } = me) =>
  MemoryInsightsSchema.parse((await call('GET', `/projects/DEMO/memory/insights${query}`)).json())
const preview = async (chat?: string, { call } = me) =>
  MemoryPreviewSchema.parse((await call('GET', `/projects/DEMO/memory/preview${chat ? `?chat=${chat}` : ''}`)).json())
type NewItem = Partial<typeof memoryItems.$inferInsert> & { title: string }
const addItems = (...items: NewItem[]) =>
  api.db.insert(memoryItems).values(items.map((item) => ({ projectId, scope: 'project' as const, ...item })))
async function startChat({ call } = me, input: object = { projectId }) {
  return ((await call('POST', '/chat/sessions', input)).json() as { id: string }).id
}
async function remember(person: Person, level: PersonalMemoryLevel, chat: string | null, ...texts: string[]) {
  const sessionId = level === 'conversation' ? chat : null
  const owner = { orgId: person.caller.me.organization.id, userId: person.id }
  const source = chat ? ('chat' as const) : ('manual' as const)
  await api.db
    .insert(personalMemories)
    .values(texts.map((text) => ({ ...owner, sessionId, learnedInId: chat, source, text })))
}
const countOf = (counts: { value: string; count: number }[]) =>
  Object.fromEntries(counts.map(({ value, count }) => [value, count]))

it('counts the items of the project and only the own ones of the person', async () => {
  const [mine, elsewhere, theirs] = [await startChat(), await startChat(me, {}), await startChat(other)]
  await addItems(
    { title: 'A', kind: 'decision' },
    { title: 'B', status: 'proposed', source: 'run' },
    { title: 'C', scope: 'story', status: 'archived' },
  )
  await remember(me, 'personal', null, 'I like tea')
  await remember(me, 'conversation', mine, 'Only here')
  await remember(me, 'conversation', elsewhere, 'In a chat without this project')
  await remember(other, 'personal', null, 'Their secret')
  await remember(other, 'conversation', theirs, 'Their plan')

  const found = await insights()
  expect(countOf(found.counts.level)).toEqual({ project: 2, story: 1, personal: 1, conversation: 1 })
  expect(countOf(found.counts.kind)).toEqual({ note: 2, decision: 1 })
  expect(countOf(found.counts.status)).toEqual({ accepted: 1, proposed: 1, archived: 1 })
  expect(countOf(found.counts.source)).toEqual({ manual: 3, run: 1, chat: 1 })
  expect(found.chats.map(({ id }) => id)).toEqual([mine])
  const text = JSON.stringify([found, await preview(), await preview(mine)])
  expect(text).toContain('I like tea')
  expect(text).not.toContain('Their')
  expect(text).not.toContain('without this project')

  // Nobody gets into the chat of someone else, or sees the memory of a project they are not in.
  for (const chat of [theirs, elsewhere, crypto.randomUUID(), 'x']) {
    const { statusCode } = await me.call('GET', `/projects/DEMO/memory/preview?chat=${chat}`)
    expect(statusCode, chat).toBe(chat === 'x' ? 400 : 404)
  }
  const stranger = await api.person(null)
  for (const path of ['insights', 'preview']) {
    expect((await stranger.call('GET', `/projects/DEMO/memory/${path}`)).statusCode).toBe(404)
  }
})

it('says where each item came from, without a link to what is gone', async () => {
  const [story] = await api.db
    .insert(stories)
    .values({ projectId, number: 7, title: 'Pay', createdById: me.id })
    .returning()
  const newRun = { projectId, workflowVersion: 1, workflowName: 'Quick fix', specSnapshot: QUICK_FIX }
  const started = { driver: 'orchestrator', origin: 'web', status: 'failed', prompt: 'x', userId: me.id } as const
  const [run, gone] = await api.db
    .insert(runs)
    .values([
      { ...newRun, ...started },
      { ...newRun, ...started },
    ])
    .returning()
  const [session] = await api.db
    .insert(debugSessions)
    .values({ runId: run!.id, trigger: 'person', status: 'resolved' })
    .returning()
  const leaver = await api.person('developer', projectId)
  const chat = await startChat()
  await addItems(
    { title: 'solved', source: 'debug', runId: run!.id, storyId: story!.id, createdById: other.id },
    { title: 'lost run', source: 'run', runId: gone!.id },
    { title: 'by a leaver', createdById: leaver.id },
    { title: 'by the platform', source: 'profile' },
  )
  await remember(me, 'personal', chat, 'from a chat')
  await api.db.delete(runs).where(eq(runs.id, gone!.id))
  await api.db.delete(users).where(eq(users.id, leaver.id))
  await api.db.delete(chatSessions).where(eq(chatSessions.id, chat))

  const { items } = await insights()
  expect(Object.fromEntries(items.map(({ text, origins }) => [text, origins]))).toEqual({
    solved: [
      { type: 'debug', name: 'a solved failure', ref: session!.id },
      { type: 'run', name: 'Quick fix', ref: run!.id },
      { type: 'story', name: 'DEMO-7 Pay', ref: '7' },
      { type: 'person', name: other.caller.me.user.displayName, ref: null },
    ],
    'lost run': [{ type: 'run', name: null, ref: null }],
    'by a leaver': [{ type: 'person', name: null, ref: null }],
    'by the platform': [],
    'from a chat': [{ type: 'chat', name: null, ref: null }],
  })
})

it('finds what is never used and what is very old', async () => {
  const long = 'x'.repeat(7_990)
  const old = new Date('2025-01-01T00:00:00Z')
  await addItems(
    { title: 'pinned', pinned: true },
    ...Array.from({ length: 4 }, (_, i) => ({ title: `long ${i}`, content: long, pinned: true, updatedAt: old })),
    { title: 'in a run' },
    { title: 'never' },
    { title: 'rejected', status: 'rejected' as const, updatedAt: old },
  )
  const [used] = await api.db.select().from(memoryItems).where(eq(memoryItems.title, 'in a run'))
  const [run] = await api.db
    .insert(runs)
    .values({
      ...{ projectId, workflowVersion: 1, workflowName: 'Quick fix', specSnapshot: QUICK_FIX, prompt: 'x' },
      ...{ driver: 'orchestrator', origin: 'web', status: 'failed', userId: me.id },
    })
    .returning()
  const piece: ContextPiece = {
    ...{ type: 'memory', memoryId: used!.id, title: 'in a run', group: 'decisions' },
    ...{ reasons: ['x'], score: 1, tokens: 1, pinned: false },
  }
  const given = (purpose: 'plan' | 'implement'): typeof contextPackages.$inferInsert => ({
    ...{ projectId, runId: run!.id, stepId: 'a', purpose, task: 'x', branch: 'main', commitSha: 'a'.repeat(40) },
    ...{ search: 'words', budget: 10, tokens: 1, pieces: [piece], leftOut: { count: 0, places: [] } },
  })
  // Two packages of one run.
  await api.db.insert(contextPackages).values([given('plan'), given('implement')])

  const { items, shown } = await insights()
  const useOf = Object.fromEntries(items.map(({ text, use, runs: count }) => [text, [use, count]]))
  expect(useOf).toMatchObject({
    pinned: ['always', 0],
    'in a run': ['runs', 1],
    never: ['never', 0],
    rejected: ['off', 0],
  })
  // A long text is cut at 2,000 characters, so three of them fit in 8,000 beside the first one.
  const noRoom = items.filter(({ use }) => use === 'no_room')
  expect(noRoom).toHaveLength(1)
  expect(shown).toEqual({ all: 8, unused: 2, old: 4 })
  expect((await insights('?show=unused')).items.map(({ text }) => text).sort()).toEqual([noRoom[0]!.text, 'never'])
  expect((await insights('?show=old')).items.every(({ isOld }) => isOld)).toBe(true)
  expect((await insights('?page=2')).items).toEqual([])
  expect((await preview()).leftOut.map(({ text }) => text.slice(0, 6))).toEqual([noRoom[0]!.text])
})

describe('the preview', () => {
  it('is exactly what the chat sends, for every assistant', async () => {
    await addItems({ title: 'Use UTC', content: 'In\nthe database', pinned: true }, { title: 'Not pinned' })
    await remember(me, 'personal', null, 'I like tea', ...Array.from({ length: 8 }, (_, i) => `${i}${'y'.repeat(900)}`))
    for (const assistant of ['default', 'stories', 'memory']) {
      const chat = await startChat(me, { projectId, assistant })
      await remember(me, 'conversation', chat, `Only for ${assistant}`)
      await me.call('POST', `/chat/sessions/${chat}/turns`, { content: 'Hi' })
      const { messages } = provider.requests.at(-1)!.body as { messages: { content: string }[] }
      const { text, leftOut, levels } = await preview(chat)
      expect(text).toContain(`Only for ${assistant}`)
      expect(text).toContain('Use UTC: In the database')
      expect(text).not.toContain('Not pinned')
      // The whole section, from its heading to the next one.
      const [, sent] = /\n\n(## Memory\n[^]*?)(?=\n\n## |$)/.exec(messages[0]!.content)!
      expect(sent).toBe(text)
      expect(leftOut.length).toBeGreaterThan(0)
      for (const item of leftOut) expect(messages[0]!.content).not.toContain(item.text)
      for (const { used, max } of levels) expect(used).toBeLessThanOrEqual(max)
    }
  })

  it('has nothing of other chats for a new one, and is empty without memory', async () => {
    const chat = await startChat()
    expect((await preview()).text).toBe('')
    await remember(me, 'conversation', chat, 'Only here')
    expect((await preview()).text).toBe('')
    expect((await preview(chat)).text).toContain('Only here')
  })
})
