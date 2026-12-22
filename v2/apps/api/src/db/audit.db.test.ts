import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { withDb, type Db } from './client.js'
import { runMigrations } from './migrate.js'
import { auditLog, organizations, projects, users } from './schema.js'
import { createTestDatabase } from './testDatabase.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let ids: { org: string; project: string; user: string }

const run = <T>(work: (db: Db) => Promise<T>) => withDb(database.url, work)
const entries = (db: Db) => db.select().from(auditLog).orderBy(auditLog.id)

beforeAll(async () => {
  database = await createTestDatabase()
  await run(async (db) => {
    await runMigrations(db)
    const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
    const orgId = org!.id
    const [project] = await db.insert(projects).values({ orgId, key: 'ONE', name: 'One' }).returning()
    const [user] = await db.insert(users).values({ orgId, email: 'ada@example.com', displayName: 'Ada' }).returning()
    ids = { org: orgId, project: project!.id, user: user!.id }
    const entry = { orgId, projectId: ids.project, actorId: ids.user, targetType: 'story', targetId: '1' }
    await db.insert(auditLog).values([
      { ...entry, action: 'story.created', after: { title: 'A' }, client: 'web' },
      { ...entry, action: 'story.updated', before: { title: 'A' }, after: { title: 'B' }, client: 'extension' },
    ])
  })
})
afterAll(() => database?.drop())

it.each([
  ['an update', (db: Db) => db.update(auditLog).set({ action: 'nothing' })],
  ['a delete', (db: Db) => db.delete(auditLog)],
  ['a truncate', (db: Db) => db.execute(sql`truncate audit_log`)],
])('refuses %s', async (_name, change) => {
  const before = await run(entries)
  await expect(run(async (db) => void (await change(db)))).rejects.toMatchObject({
    cause: { code: '23001', message: expect.stringContaining('append-only') },
  })
  expect(await run(entries)).toEqual(before)
})

it('keeps the entries of a deleted user, project and organization', async () => {
  const left = await run(async (db) => {
    await db.delete(projects).where(eq(projects.id, ids.project))
    await db.delete(users).where(eq(users.id, ids.user))
    await db.delete(organizations).where(eq(organizations.id, ids.org))
    return entries(db)
  })
  expect(left).toHaveLength(2)
  expect(left[1]).toMatchObject({ orgId: ids.org, projectId: ids.project, actorId: ids.user, after: { title: 'B' } })
})
