import { EMBEDDING_DIMENSIONS } from '@adlc/contracts'
import { asc, cosineDistance, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { STORY_DELIVERY } from './catalog.js'
import { withDb, type Db } from './client.js'
import { runMigrations } from './migrate.js'
import { memoryItems, organizations, projects, runs, stories, users } from './schema.js'
import { createTestDatabase } from './testDatabase.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let ids: { project: string; otherProject: string; user: string; story: string; run: string }

const run = <T>(work: (db: Db) => Promise<T>) => withDb(database.url, work)
const violates = (constraint: string) => ({ cause: { constraint } })

/** A vector that points along one axis, or between two. */
function vectorOf(...axes: number[]): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  for (const axis of axes) vector[axis] = 1
  return vector
}
const embedded = (vector: number[]) => ({
  embedding: vector,
  embeddingModel: 'text-embedding-3-small',
  embeddingHash: 'hash',
  embeddedAt: new Date(),
})

beforeAll(async () => {
  database = await createTestDatabase()
  await run(runMigrations)
})
afterAll(() => database?.drop())

beforeEach(async () => {
  ids = await run(async (db) => {
    await db.delete(projects)
    await db.delete(users)
    await db.delete(organizations)
    const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
    const [project, otherProject] = await db
      .insert(projects)
      .values([
        { orgId: org!.id, key: 'ONE', name: 'One' },
        { orgId: org!.id, key: 'TWO', name: 'Two' },
      ])
      .returning()
    const [user] = await db
      .insert(users)
      .values({ orgId: org!.id, email: 'ada@example.com', displayName: 'Ada' })
      .returning()
    const [story] = await db.insert(stories).values({ projectId: project!.id, number: 1, title: 'Story' }).returning()
    const [agentRun] = await db
      .insert(runs)
      .values({
        projectId: project!.id,
        workflowName: STORY_DELIVERY.name,
        specSnapshot: STORY_DELIVERY,
        driver: 'orchestrator',
        origin: 'web',
        status: 'completed',
      })
      .returning()
    return {
      project: project!.id,
      otherProject: otherProject!.id,
      user: user!.id,
      story: story!.id,
      run: agentRun!.id,
    }
  })
})

const addItem = (item: Partial<typeof memoryItems.$inferInsert> = {}) =>
  run(async (db) => {
    const [row] = await db
      .insert(memoryItems)
      .values({ projectId: ids.project, scope: 'project', title: 'Item', ...item })
      .returning()
    return row!
  })

describe('memory_items', () => {
  it('start as accepted manual notes without an embedding', async () => {
    const item = await addItem()
    expect(item).toMatchObject({
      kind: 'note',
      status: 'accepted',
      source: 'manual',
      pinned: false,
      tags: [],
      fileRefs: [],
      embedding: null,
      embeddingModel: null,
    })
  })

  it('find the nearest items by cosine distance', async () => {
    await addItem({ title: 'Far', ...embedded(vectorOf(1)) })
    await addItem({ title: 'Near', ...embedded(vectorOf(0)) })
    await addItem({ title: 'Between', ...embedded(vectorOf(0, 1)) })
    await addItem({ title: 'Not embedded' })
    const query = vectorOf(0)
    const rows = await run((db) =>
      db
        .select({ title: memoryItems.title, distance: cosineDistance(memoryItems.embedding, query) })
        .from(memoryItems)
        .where(sql`${memoryItems.embedding} is not null`)
        .orderBy(asc(cosineDistance(memoryItems.embedding, query))),
    )
    expect(rows.map((row) => row.title)).toEqual(['Near', 'Between', 'Far'])
    expect(rows[0]!.distance).toBeCloseTo(0)
    expect(rows[2]!.distance).toBeCloseTo(1)
  })

  it('keep the vector exactly as written', async () => {
    const vector = vectorOf(5, 7)
    const item = await addItem(embedded(vector))
    expect(item.embedding).toHaveLength(EMBEDDING_DIMENSIONS)
    expect(item.embedding).toEqual(vector)
  })

  it(`refuse a vector that does not have ${EMBEDDING_DIMENSIONS} dimensions`, async () => {
    await expect(addItem(embedded([1, 0, 0]))).rejects.toMatchObject({
      cause: { message: expect.stringContaining(`expected ${EMBEDDING_DIMENSIONS} dimensions`) },
    })
  })

  it('refuse an embedding without its model, hash and time, and those without an embedding', async () => {
    await expect(addItem({ embedding: vectorOf(0) })).rejects.toMatchObject(violates('memory_items_embedding_complete'))
    await expect(addItem({ embeddingModel: 'm' })).rejects.toMatchObject(violates('memory_items_embedding_complete'))
    await expect(addItem({ ...embedded(vectorOf(0)), embeddingHash: null })).rejects.toMatchObject(
      violates('memory_items_embedding_complete'),
    )
  })

  it('use the HNSW index for a nearest-neighbour search', async () => {
    await addItem(embedded(vectorOf(0)))
    // With a handful of rows Postgres would rather read the table, so the test asks it not to.
    const plan = await run((db) =>
      db.transaction(async (tx) => {
        await tx.execute(sql`set local enable_seqscan = off`)
        const literal = `[${vectorOf(0).join(',')}]`
        const { rows } = await tx.execute<{ 'QUERY PLAN': string }>(
          sql`explain select id from memory_items order by embedding <=> ${literal}::vector limit 5`,
        )
        return rows.map((row) => row['QUERY PLAN']).join('\n')
      }),
    )
    expect(plan).toContain('memory_items_embedding_idx')
  })

  it('find items by keyword through the generated search terms', async () => {
    await addItem({ title: 'Database', content: 'Always run the migrations before the seed.' })
    await addItem({ title: 'Style', content: 'Use two spaces.' })
    const rows = await run((db) =>
      db
        .select({ title: memoryItems.title })
        .from(memoryItems)
        .where(sql`${memoryItems.search} @@ plainto_tsquery('english', 'migration')`),
    )
    expect(rows).toEqual([{ title: 'Database' }])
  })

  it('capture the same thing only once per project', async () => {
    const captured = { source: 'run', sourceRef: 'run:1:summary' } as const
    await addItem(captured)
    await expect(addItem(captured)).rejects.toMatchObject(violates('memory_items_project_id_source_source_ref_unique'))
    await addItem({ ...captured, projectId: ids.otherProject })
    await addItem({ ...captured, source: 'story_done' })
    await addItem({ source: 'manual' })
    await addItem({ source: 'manual' })
  })

  it('outlive their story, run, author and the item they were promoted from', async () => {
    const storyItem = await addItem({
      scope: 'story',
      storyId: ids.story,
      runId: ids.run,
      createdById: ids.user,
      decidedById: ids.user,
    })
    const promoted = await addItem({ source: 'promotion', promotedFromId: storyItem.id, storyId: ids.story })
    const after = await run(async (db) => {
      await db.delete(memoryItems).where(eq(memoryItems.id, storyItem.id))
      await db.delete(stories)
      await db.delete(runs)
      await db.delete(users)
      return db.select().from(memoryItems)
    })
    expect(after).toEqual([
      expect.objectContaining({ id: promoted.id, storyId: null, promotedFromId: null, createdById: null }),
    ])
  })

  it('are deleted with their project', async () => {
    await addItem()
    await addItem({ projectId: ids.otherProject })
    const left = await run(async (db) => {
      await db.delete(projects).where(eq(projects.id, ids.project))
      return db.select({ projectId: memoryItems.projectId }).from(memoryItems)
    })
    expect(left).toEqual([{ projectId: ids.otherProject }])
  })
})
