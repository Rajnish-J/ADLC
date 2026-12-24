import { EMBEDDING_DIMENSIONS } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AiError, createAiClient } from '../ai/client.js'
import { sendJson, startFakeProvider, type FakeHandler } from '../ai/fakeProvider.js'
import { openDb, type Db } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { memoryItems, organizations, projects } from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { reindexMemory, type ReindexOptions } from './reindex.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let db: Db
let close: () => Promise<void>
let provider: Awaited<ReturnType<typeof startFakeProvider>>
let projectId: string

const embeddings: FakeHandler = ({ body }, response) => {
  const data = (body!.input as string[]).map((_input, index) => ({
    index,
    embedding: new Array<number>(EMBEDDING_DIMENSIONS).fill(1),
  }))
  sendJson(response, 200, { data })
}
const inputs = () => provider.requests.map((request) => request.body!.input as string[])

const client = (embeddingModel = 'embed') =>
  createAiClient({ baseUrl: provider.url, apiKey: 'k', chatModel: 'chat', embeddingModel, contextWindow: null })!
const reindex = (options?: ReindexOptions, model?: string) => reindexMemory(db, client(model), options)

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
  provider.answer(embeddings)
  await db.delete(projects)
  await db.delete(organizations)
  const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
  const [project] = await db.insert(projects).values({ orgId: org!.id, key: 'ONE', name: 'One' }).returning()
  projectId = project!.id
})

const add = async (title: string, item: Partial<typeof memoryItems.$inferInsert> = {}) => {
  const [row] = await db
    .insert(memoryItems)
    .values({ projectId, scope: 'project', title, ...item })
    .returning()
  return row!
}
const all = () => db.select().from(memoryItems)
const vectorless = async () => (await all()).filter((item) => item.embedding === null).length

describe('reindex', () => {
  it('embeds accepted and proposed items in batches, without changing when they were updated', async () => {
    const first = await add('One', { content: 'Body' })
    await add('Two', { status: 'proposed' })
    await add('Three')
    await add('Rejected', { status: 'rejected' })
    await add('Archived', { status: 'archived' })

    expect(await reindex({ batchSize: 2 })).toEqual({ embedded: 3, skipped: 0 })
    expect(inputs().map((batch) => batch.length)).toEqual([2, 1])
    expect(inputs().flat().sort()).toEqual(['One\n\nBody', 'Three', 'Two'])
    expect(await vectorless()).toBe(2)
    const [item] = await db.select().from(memoryItems).where(eq(memoryItems.id, first.id))
    expect(item).toMatchObject({ embeddingModel: 'embed', updatedAt: first.updatedAt })
    expect(item!.embeddedAt).not.toBeNull()
  })

  it('embeds again only what changed, or everything when the model changed or when forced', async () => {
    const item = await add('One')
    await add('Two')
    await reindex()
    provider.requests.length = 0

    expect(await reindex()).toEqual({ embedded: 0, skipped: 2 })
    expect(provider.requests).toEqual([])

    await db.update(memoryItems).set({ content: 'New text' }).where(eq(memoryItems.id, item.id))
    expect(await reindex()).toEqual({ embedded: 1, skipped: 1 })
    expect(await reindex({}, 'other-model')).toEqual({ embedded: 2, skipped: 0 })
    expect(await reindex({ force: true }, 'other-model')).toEqual({ embedded: 2, skipped: 0 })
  })

  it('keeps the batches it finished when the provider fails, and carries on next time', async () => {
    await add('One')
    await add('Two')
    await add('Three')
    provider.answer((request, response) =>
      provider.requests.length > 1 ? sendJson(response, 500, {}) : embeddings(request, response),
    )
    await expect(reindex({ batchSize: 1 })).rejects.toBeInstanceOf(AiError)
    expect(await vectorless()).toBe(2)

    provider.answer(embeddings)
    expect(await reindex({ batchSize: 1 })).toEqual({ embedded: 2, skipped: 1 })
    expect(await vectorless()).toBe(0)
  })
})
