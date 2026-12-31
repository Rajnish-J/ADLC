import { EMBEDDING_DIMENSIONS, MemorySearchSchema, type MemorySearchInput } from '@adlc/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createAiClient } from '../ai/client.js'
import { sendJson, startFakeProvider, type FakeHandler } from '../ai/fakeProvider.js'
import { openDb, type Db } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { memoryItems, organizations, projects } from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { searchMemory, type MemorySearchOptions } from './search.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let db: Db
let close: () => Promise<void>
let provider: Awaited<ReturnType<typeof startFakeProvider>>
let ids: { project: string; other: string }

/** A vector that points along one axis, or between two. */
function vectorOf(...axes: number[]): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  for (const axis of axes) vector[axis] = 1
  return vector
}

/** Every query is embedded along the first axis. */
const answering =
  (vector: number[]): FakeHandler =>
  (_request, response) =>
    sendJson(response, 200, { data: [{ index: 0, embedding: vector }] })

const client = (embeddingModel: string | null = 'embed') =>
  createAiClient({ baseUrl: provider.url, apiKey: 'k', chatModel: 'chat', embeddingModel, contextWindow: null })!

beforeAll(async () => {
  provider = await startFakeProvider()
  database = await createTestDatabase()
  ;({ db, close } = openDb(database.url))
  await runMigrations(db)
})
afterAll(async () => {
  await provider?.close()
  await close?.()
  await database?.drop()
})

beforeEach(async () => {
  provider.requests.length = 0
  provider.answer(answering(vectorOf(0)))
  await db.delete(projects)
  await db.delete(organizations)
  const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
  const [project, other] = await db
    .insert(projects)
    .values([
      { orgId: org!.id, key: 'ONE', name: 'One' },
      { orgId: org!.id, key: 'TWO', name: 'Two' },
    ])
    .returning()
  ids = { project: project!.id, other: other!.id }
})

const add = async (title: string, item: Partial<typeof memoryItems.$inferInsert> = {}) => {
  const [row] = await db
    .insert(memoryItems)
    .values({ projectId: ids.project, scope: 'project', title, ...item })
    .returning()
  return row!
}
const embedded = (vector: number[], model = 'embed') => ({
  embedding: vector,
  embeddingModel: model,
  embeddingHash: 'hash',
  embeddedAt: new Date(),
})
const search = (ai: ReturnType<typeof client> | null, input: MemorySearchInput, options?: MemorySearchOptions) =>
  searchMemory(db, ai, ids.project, input, options)
const found = async (ai: ReturnType<typeof client> | null, input: MemorySearchInput) =>
  (await search(ai, input)).results.map((result) => [result.item.title, result.match])

describe('keyword search', () => {
  it.each([
    ['without AI', () => null],
    ['without an embedding model', () => client(null)],
  ])('is used %s, and asks the provider for nothing', async (_name, ai) => {
    await add('Migrations', { content: 'Run the migrations before the seed.', ...embedded(vectorOf(1)) })
    await add('Style', { content: 'Use two spaces.', source: 'run' })
    const result = await search(ai(), { q: 'migration' })
    expect(MemorySearchSchema.parse(result)).toEqual(result)
    expect(result).toMatchObject({ mode: 'keyword', results: [{ match: 'keyword', score: 1 }] })
    expect(result.results[0]!.item).toMatchObject({ title: 'Migrations', source: 'manual' })
    expect(provider.requests).toEqual([])
  })

  it('ranks better matches higher, with a lower score for each place', async () => {
    await add('Note', { content: 'One mention of money.' })
    await add('Money money', { content: 'Money is stored in cents. Money matters.' })
    const { results } = await search(null, { q: 'money' })
    expect(results.map((result) => result.item.title)).toEqual(['Money money', 'Note'])
    expect(results[0]!.score).toBeGreaterThan(results[1]!.score)
  })
})

describe('hybrid search', () => {
  it('finds items by meaning and by words, those found both ways first', async () => {
    await add('Cents', { content: 'Amounts are integers.', ...embedded(vectorOf(0)) })
    await add('Currency rounding', { ...embedded(vectorOf(0, 1)) })
    await add('Currency list', {})
    await add('Unrelated', { ...embedded(vectorOf(2)) })
    const result = await search(client(), { q: 'currency' })
    expect(result.mode).toBe('hybrid')
    expect(result.results.map((r) => [r.item.title, r.match])).toEqual([
      ['Currency rounding', 'both'],
      expect.anything(),
      expect.anything(),
    ])
    expect(Object.fromEntries(result.results.map((r) => [r.item.title, r.match]))).toEqual({
      'Currency rounding': 'both',
      Cents: 'semantic',
      'Currency list': 'keyword',
    })
    for (const { score } of result.results) {
      expect(score).toBeGreaterThan(0)
      expect(score).toBeLessThanOrEqual(1)
    }
  })

  it('leaves out vectors of another model', async () => {
    await add('Old', { ...embedded(vectorOf(0), 'old-model') })
    expect(await found(client(), { q: 'anything' })).toEqual([])
  })

  it('finds the items of a small project among many nearer ones of another', async () => {
    await db.insert(memoryItems).values(
      Array.from({ length: 200 }, (_, i) => ({
        projectId: ids.other,
        scope: 'project' as const,
        title: `Other ${i}`,
        ...embedded(vectorOf(0)),
      })),
    )
    await add('Mine', { ...embedded(vectorOf(0, 1)) })
    expect(await found(client(), { q: 'anything' })).toEqual([['Mine', 'semantic']])
  })
})

describe('filters', () => {
  it.each([
    ['without AI', () => null],
    ['with embeddings', () => client()],
  ])('apply to every search %s', async (_name, ai) => {
    const vector = embedded(vectorOf(0))
    await add('Money accepted', vector)
    await add('Money proposed', { ...vector, status: 'proposed', kind: 'decision' })
    await add('Money rejected', { ...vector, status: 'rejected' })
    await add('Money archived', { ...vector, status: 'archived' })
    await add('Money story', { ...vector, scope: 'story' })
    await add('Money elsewhere', { ...vector, projectId: ids.other })
    const titles = async (input: Omit<MemorySearchInput, 'q'>) =>
      (await search(ai(), { q: 'money', ...input })).results.map((r) => r.item.title).sort()

    expect(await titles({})).toEqual(['Money accepted', 'Money proposed', 'Money story'])
    expect(await titles({ status: 'archived' })).toEqual(['Money archived'])
    expect(await titles({ scope: 'story' })).toEqual(['Money story'])
    expect(await titles({ kind: 'decision' })).toEqual(['Money proposed'])
    expect(await titles({ limit: 1 })).toHaveLength(1)
  })
})

describe('when the provider cannot be used', () => {
  const fallsBack = async (handler: FakeHandler, options?: MemorySearchOptions) => {
    await add('Money', embedded(vectorOf(0)))
    provider.answer(handler)
    const errors: unknown[] = []
    const result = await search(client(), { q: 'money' }, { ...options, onFallback: (error) => errors.push(error) })
    expect(result).toMatchObject({ mode: 'keyword', results: [{ match: 'keyword' }] })
    expect(errors).toHaveLength(1)
  }

  it('falls back to keywords when the request is refused', () =>
    fallsBack((_request, response) => sendJson(response, 500, {})))

  it('falls back to keywords when the vector has the wrong length', () => fallsBack(answering([1, 0, 0])))

  it('falls back to keywords when the provider is too slow', () => fallsBack(() => {}, { embedTimeoutMs: 50 }))
})

it('refuses an empty search', async () => {
  await expect(search(null, { q: ' ' })).rejects.toMatchObject({ statusCode: 400 })
})
