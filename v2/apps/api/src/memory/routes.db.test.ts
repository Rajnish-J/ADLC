import {
  ApiErrorSchema,
  EMBEDDING_DIMENSIONS,
  MemoryItemSchema,
  MemorySearchSchema,
  type MemoryItem,
} from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { sendJson, startFakeProvider, type FakeHandler } from '../ai/fakeProvider.js'
import { memoryItems, runs, stories } from '../db/schema.js'

let api: Awaited<ReturnType<typeof openTestApi>>
let provider: Awaited<ReturnType<typeof startFakeProvider>>
type Person = Awaited<ReturnType<typeof api.person>>
let lead: Person
let developer: Person
let viewer: Person
let outsider: Person
let projectId: string
/** A story of the developer, one of nobody and one of another project. */
let storyIds: { own: string; unassigned: string; foreign: string }

const MEMORY = '/projects/DEMO/memory'
const MISSING = '00000000-0000-4000-8000-000000000000'

/** Every text gets the same vector, so everything is alike. */
const embedding: FakeHandler = (request, response) => {
  const inputs = request.body!.input as string[]
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  vector[0] = 1
  sendJson(response, 200, { data: inputs.map((_text, index) => ({ index, embedding: vector })) })
}

beforeAll(async () => {
  provider = await startFakeProvider()
  api = await openTestApi({
    ai: { baseUrl: provider.url, apiKey: 'k', chatModel: 'chat', embeddingModel: 'embed', contextWindow: null },
  })
})
afterAll(async () => {
  await api?.close()
  await provider?.close()
})

beforeEach(async () => {
  await api.reset()
  provider.requests.length = 0
  provider.answer(embedding)
  projectId = (await api.addProject('DEMO')).id
  const otherId = (await api.addProject('OTHER')).id
  lead = await api.person('lead', projectId)
  developer = await api.person('developer', projectId)
  viewer = await api.person('viewer', projectId)
  outsider = await api.person(null)
  const [own, unassigned, foreign] = await api.db
    .insert(stories)
    .values([
      { projectId, number: 1, title: 'Own', rank: 1, assigneeId: developer.id },
      { projectId, number: 2, title: 'Unassigned', rank: 2, assigneeId: null },
      { projectId: otherId, number: 1, title: 'Foreign', rank: 1, assigneeId: null },
    ])
    .returning()
  storyIds = { own: own!.id, unassigned: unassigned!.id, foreign: foreign!.id }
})

async function add(input: object = {}, who: Person = lead): Promise<MemoryItem> {
  const response = await who.call('POST', MEMORY, { title: 'Money', ...input })
  expect(response.statusCode, response.body).toBe(201)
  return MemoryItemSchema.parse(response.json())
}

const titles = async (query = '', who: Person = viewer) => {
  const response = await who.call('GET', `${MEMORY}${query}`)
  expect(response.statusCode, response.body).toBe(200)
  return MemoryItemSchema.array()
    .parse(response.json())
    .map((item) => item.title)
}

const search = async (query: string) => {
  const response = await viewer.call('GET', `${MEMORY}/search?${query}`)
  expect(response.statusCode, response.body).toBe(200)
  return MemorySearchSchema.parse(response.json())
}

const refusal = (response: { statusCode: number; json: () => unknown }) => [
  response.statusCode,
  ApiErrorSchema.parse(response.json()).error,
]

describe('create', () => {
  it('saves a project item as decided by its curator, records it and announces it', async () => {
    const item = await add({ content: 'In cents.', tags: ['Billing'], pinned: true })
    expect(item).toMatchObject({
      scope: 'project',
      kind: 'note',
      status: 'accepted',
      source: 'manual',
      tags: ['billing'],
      pinned: true,
      createdById: lead.id,
      decidedById: lead.id,
    })
    const entry = (await api.audit()).at(-1)!
    expect(entry).toMatchObject({ action: 'memory.created', targetId: item.id, actorId: lead.id })
    expect(JSON.stringify(entry)).not.toContain('In cents.')
    expect(api.events.at(-1)?.event).toMatchObject({ type: 'memory.changed', memoryId: item.id, storyNumber: null })
  })

  it('saves a story item of the developer on their own story', async () => {
    const item = await add({ scope: 'story', storyId: storyIds.own }, developer)
    expect(item).toMatchObject({ scope: 'story', storyId: storyIds.own, decidedById: null })
    expect(api.events.at(-1)?.event).toMatchObject({ type: 'memory.changed', storyNumber: 1, action: 'created' })
  })

  it('takes a run of the story, and marks the item as captured from it', async () => {
    const [run] = await api.db
      .insert(runs)
      .values({
        projectId,
        storyId: storyIds.own,
        workflowName: 'Flow',
        specSnapshot: {} as never,
        driver: 'orchestrator',
        origin: 'web',
        status: 'running',
      })
      .returning()
    const item = await add({ scope: 'story', storyId: storyIds.own, runId: run!.id })
    expect(item).toMatchObject({ source: 'run', runId: run!.id })

    const other = { title: 'x', scope: 'story', storyId: storyIds.unassigned, runId: run!.id }
    expect(refusal(await lead.call('POST', MEMORY, other))).toEqual([409, 'run_of_another_story'])
    expect(refusal(await lead.call('POST', MEMORY, { title: 'x', runId: MISSING }))).toEqual([404, 'not_found'])
  })

  it('refuses a story of another project, and bad input', async () => {
    const foreign = { title: 'x', scope: 'story', storyId: storyIds.foreign }
    expect(refusal(await lead.call('POST', MEMORY, foreign))).toEqual([404, 'not_found'])
    for (const input of [{}, { title: 'x', scope: 'story' }, { title: 'x', status: 'accepted' }]) {
      expect(refusal(await lead.call('POST', MEMORY, input))).toEqual([400, 'invalid_request'])
    }
  })
})

describe('list', () => {
  beforeEach(async () => {
    await add({ title: 'Decision', kind: 'decision' })
    await add({ title: 'Story note', scope: 'story', storyId: storyIds.own })
    await add({ title: 'Pinned', pinned: true })
    const gone = await add({ title: 'Gone' })
    await lead.call('POST', `${MEMORY}/${gone.id}/archive`)
  })

  it('shows pinned items first, then the newest, and leaves archived ones out', async () => {
    expect(await titles()).toEqual(['Pinned', 'Story note', 'Decision'])
  })

  it('filters by scope, story, kind and status', async () => {
    expect(await titles('?scope=story')).toEqual(['Story note'])
    expect(await titles(`?storyId=${storyIds.own}`)).toEqual(['Story note'])
    expect(await titles('?kind=decision')).toEqual(['Decision'])
    expect(await titles('?status=archived')).toEqual(['Gone'])
    expect(await titles('?scope=project&kind=note')).toEqual(['Pinned'])
  })

  it('refuses a filter it does not know', async () => {
    expect(refusal(await viewer.call('GET', `${MEMORY}?kind=poem`))).toEqual([400, 'invalid_request'])
  })
})

describe('search', () => {
  it('finds a new item by words and by meaning, with the filters', async () => {
    const item = await add({ title: 'Amounts', content: 'Money is stored in cents.' })
    expect(item).toMatchObject({ embeddingModel: 'embed', updatedAt: item.createdAt })
    await add({ title: 'Story money', scope: 'story', storyId: storyIds.own, kind: 'learning' })

    const both = await search('q=money&scope=project')
    expect(both.mode).toBe('hybrid')
    expect(both.results.map((result) => [result.item.title, result.match])).toEqual([['Amounts', 'both']])
    expect((await search('q=money&kind=learning')).results.map((r) => r.item.title)).toEqual(['Story money'])
    expect((await search('q=money&limit=1')).results).toHaveLength(1)
  })

  it('saves the item and searches by keyword when the provider fails', async () => {
    provider.answer((_request, response) => sendJson(response, 400, {}))
    const item = await add({ title: 'Amounts', content: 'Money is stored in cents.' })
    expect(item.embeddedAt).toBeNull()
    expect(await search('q=money')).toMatchObject({ mode: 'keyword', results: [{ match: 'keyword' }] })
  })

  it.each(['', 'q=', 'q=money&limit=0', 'q=money&limit=many'])('refuses the query "%s"', async (query) => {
    expect(refusal(await viewer.call('GET', `${MEMORY}/search?${query}`))).toEqual([400, 'invalid_request'])
  })
})

describe('update and archive', () => {
  it('changes only what is given, embeds new text and records the fields', async () => {
    const item = await add({ content: 'Old.', tags: ['a'] })
    provider.requests.length = 0
    const response = await lead.call('PATCH', `${MEMORY}/${item.id}`, { content: 'New.' })
    expect(response.statusCode).toBe(200)
    const updated = MemoryItemSchema.parse(response.json())
    expect(updated).toMatchObject({ title: 'Money', content: 'New.', tags: ['a'] })
    expect(provider.requests).toHaveLength(1)
    expect((await api.audit()).at(-1)).toMatchObject({ action: 'memory.updated', after: { fields: ['content'] } })
    expect(api.events.at(-1)?.event).toMatchObject({ type: 'memory.changed', action: 'updated' })

    provider.requests.length = 0
    await lead.call('PATCH', `${MEMORY}/${item.id}`, { pinned: true })
    expect(provider.requests).toEqual([])
  })

  it('archives once, unpins, and refuses a later change', async () => {
    const item = await add({ pinned: true })
    const first = await lead.call('POST', `${MEMORY}/${item.id}/archive`)
    expect(MemoryItemSchema.parse(first.json())).toMatchObject({ status: 'archived', pinned: false })
    const entries = (await api.audit()).length
    expect((await lead.call('POST', `${MEMORY}/${item.id}/archive`)).statusCode).toBe(200)
    expect(await api.audit()).toHaveLength(entries)
    const change = await lead.call('PATCH', `${MEMORY}/${item.id}`, { title: 'x' })
    expect(refusal(change)).toEqual([409, 'memory_archived'])
  })

  it('refuses an empty change, a pinned story item and an item that is not there', async () => {
    const item = await add({ scope: 'story', storyId: storyIds.own })
    for (const input of [{}, { pinned: true }]) {
      expect(refusal(await lead.call('PATCH', `${MEMORY}/${item.id}`, input))).toEqual([400, 'invalid_request'])
    }
    const project = await add()
    for (const path of [`${MEMORY}/${MISSING}`, `${MEMORY}/nonsense`, `/projects/OTHER/memory/${project.id}`]) {
      const admin = await api.person(null, undefined, 'org_admin')
      expect(refusal(await admin.call('PATCH', path, { title: 'x' }))).toEqual([404, 'not_found'])
    }
  })
})

describe('decision', () => {
  /** Nothing proposes items over the API yet. */
  const propose = async (values: Partial<typeof memoryItems.$inferInsert> = {}) => {
    const [row] = await api.db
      .insert(memoryItems)
      .values({ projectId, scope: 'project', title: 'Proposal', content: 'Secret.', status: 'proposed', ...values })
      .returning()
    return row!.id
  }
  const decide = (id: string, input: object, who: Person = lead) => who.call('POST', `${MEMORY}/${id}/decision`, input)

  it.each([
    [true, 'accepted'],
    [false, 'rejected'],
  ])('accepted: %s makes it %s, records it and announces it', async (accepted, status) => {
    const id = await propose()
    const response = await decide(id, { accepted, comment: ' Because. ' })
    expect(response.statusCode, response.body).toBe(200)
    const item = MemoryItemSchema.parse(response.json())
    expect(item).toMatchObject({ status, decidedById: lead.id, decisionComment: 'Because.' })
    expect(item.decidedAt).not.toBeNull()
    const entry = (await api.audit()).at(-1)!
    expect(entry).toMatchObject({
      action: `memory.${status}`,
      targetType: 'memory_item',
      targetId: id,
      before: { status: 'proposed' },
      after: { status },
    })
    expect(JSON.stringify(entry)).not.toMatch(/Because|Secret/)
    expect(api.events.at(-1)?.event).toMatchObject({ type: 'memory.changed', memoryId: id, action: status })
    expect(await titles()).toEqual(accepted ? ['Proposal'] : [])
  })

  it('needs no comment, and names the story of a story item', async () => {
    const id = await propose({ scope: 'story', storyId: storyIds.own })
    const response = await decide(id, { accepted: true })
    expect(MemoryItemSchema.parse(response.json())).toMatchObject({ status: 'accepted', decisionComment: null })
    expect(api.events.at(-1)?.event).toMatchObject({ storyNumber: 1 })
  })

  it('refuses an item that is not proposed, bad input and an item that is not there', async () => {
    const id = await propose()
    expect(refusal(await decide(id, {}))).toEqual([400, 'invalid_request'])
    await decide(id, { accepted: false })
    const entries = (await api.audit()).length
    expect(refusal(await decide(id, { accepted: true }))).toEqual([409, 'memory_not_proposed'])
    expect(refusal(await decide((await add()).id, { accepted: false }))).toEqual([409, 'memory_not_proposed'])
    expect(await api.audit()).toHaveLength(entries + 1)
    expect(refusal(await decide(MISSING, { accepted: true }))).toEqual([404, 'not_found'])
  })

  it('is only for those who curate, also on the own story of a developer', async () => {
    const id = await propose({ scope: 'story', storyId: storyIds.own })
    for (const who of [developer, viewer]) {
      expect(refusal(await decide(id, { accepted: true }, who))).toEqual([403, 'forbidden'])
    }
    expect(refusal(await decide(id, { accepted: true }, outsider))).toEqual([404, 'not_found'])
    expect(await titles('?status=proposed')).toEqual(['Proposal'])
  })
})

describe('permissions', () => {
  it('lets a viewer read and search, but not write', async () => {
    const item = await add()
    expect(await titles()).toEqual(['Money'])
    expect((await search('q=money')).results).toHaveLength(1)
    const attempts = [
      viewer.call('POST', MEMORY, { title: 'x' }),
      viewer.call('POST', MEMORY, { title: 'x', scope: 'story', storyId: storyIds.own }),
      viewer.call('PATCH', `${MEMORY}/${item.id}`, { title: 'x' }),
      viewer.call('POST', `${MEMORY}/${item.id}/archive`),
    ]
    for (const response of await Promise.all(attempts)) expect(refusal(response)).toEqual([403, 'forbidden'])
  })

  it('lets a developer write on their own story only', async () => {
    const own = await add({ scope: 'story', storyId: storyIds.own }, developer)
    const changed = await developer.call('PATCH', `${MEMORY}/${own.id}`, { title: 'Mine' })
    expect(changed.statusCode).toBe(200)
    expect((await developer.call('POST', `${MEMORY}/${own.id}/archive`)).statusCode).toBe(200)

    const theirs = await add({ scope: 'story', storyId: storyIds.unassigned })
    const project = await add()
    const attempts = [
      developer.call('POST', MEMORY, { title: 'x' }),
      developer.call('POST', MEMORY, { title: 'x', scope: 'story', storyId: storyIds.unassigned }),
      developer.call('PATCH', `${MEMORY}/${theirs.id}`, { title: 'x' }),
      developer.call('PATCH', `${MEMORY}/${project.id}`, { title: 'x' }),
      developer.call('POST', `${MEMORY}/${project.id}/archive`),
    ]
    for (const response of await Promise.all(attempts)) expect(refusal(response)).toEqual([403, 'forbidden'])
  })

  it('leaves an item whose story was deleted to leads', async () => {
    const item = await add({ scope: 'story', storyId: storyIds.own }, developer)
    await api.db.delete(stories).where(eq(stories.id, storyIds.own))
    const change = await developer.call('PATCH', `${MEMORY}/${item.id}`, { title: 'x' })
    expect(refusal(change)).toEqual([403, 'forbidden'])
    expect((await lead.call('PATCH', `${MEMORY}/${item.id}`, { title: 'x' })).statusCode).toBe(200)
  })

  it('hides the project from who is not a member', async () => {
    const item = await add()
    const attempts = [
      outsider.call('GET', MEMORY),
      outsider.call('GET', `${MEMORY}/search?q=money`),
      outsider.call('POST', MEMORY, { title: 'x' }),
      outsider.call('PATCH', `${MEMORY}/${item.id}`, { title: 'x' }),
      outsider.call('POST', `${MEMORY}/${item.id}/archive`),
    ]
    for (const response of await Promise.all(attempts)) expect(refusal(response)).toEqual([404, 'not_found'])
    expect(await api.db.select().from(memoryItems)).toHaveLength(1)
  })
})
