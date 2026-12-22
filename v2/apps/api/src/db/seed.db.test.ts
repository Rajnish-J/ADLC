import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { withDb, type Db } from './client.js'
import { runMigrations } from './migrate.js'
import { organizations, projectMembers, projects, users } from './schema.js'
import { seed } from './seed.js'
import { createTestDatabase } from './testDatabase.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>

const contents = async (db: Db) => ({
  organizations: await db.select().from(organizations),
  users: await db.select().from(users).orderBy(users.email),
  projects: await db.select().from(projects),
  members: await db.select().from(projectMembers).orderBy(projectMembers.role),
})

beforeAll(async () => {
  database = await createTestDatabase()
  await withDb(database.url, async (db) => {
    await runMigrations(db)
    await seed(db)
  })
})
afterAll(() => database?.drop())

it('creates one organization, an org admin, two demo users and one demo project', async () => {
  const data = await withDb(database.url, contents)
  expect(data.organizations).toHaveLength(1)
  expect(data.users.map(({ email, orgRole }) => [email, orgRole])).toEqual([
    ['admin@adlc.local', 'org_admin'],
    ['developer@adlc.local', 'member'],
    ['owner@adlc.local', 'member'],
  ])
  expect(data.projects.map(({ key }) => key)).toEqual(['DEMO'])
  expect(data.members.map(({ role }) => role)).toEqual(['owner', 'developer'])
})

it('changes nothing when it runs again, and keeps edits', async () => {
  await withDb(database.url, async (db) => {
    await db.update(users).set({ displayName: 'Renamed' }).where(eq(users.email, 'owner@adlc.local'))
    await db.delete(projectMembers).where(eq(projectMembers.role, 'developer'))
    const before = await contents(db)
    await seed(db)
    expect(await contents(db)).toEqual(before)
  })
})
