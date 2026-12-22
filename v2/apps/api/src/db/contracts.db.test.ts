// The tables and the shared contracts describe the same data: seeded rows, sent as JSON, are valid DTOs.
import { MemberSchema, MeSchema, ProjectSchema, UserSchema } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { withDb } from './client.js'
import { runMigrations } from './migrate.js'
import { organizations, projectMembers, projects, users } from './schema.js'
import { seed } from './seed.js'
import { createTestDatabase } from './testDatabase.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>

const asJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

beforeAll(async () => {
  database = await createTestDatabase()
  await withDb(database.url, async (db) => {
    await runMigrations(db)
    await seed(db)
  })
})
afterAll(() => database?.drop())

it('user rows are valid User and Me values', async () => {
  const rows = await withDb(database.url, (db) =>
    db
      .select({ user: users, organization: organizations })
      .from(users)
      .innerJoin(organizations, eq(users.orgId, organizations.id)),
  )
  expect(rows).toHaveLength(3)
  for (const row of rows) {
    expect(UserSchema.parse(asJson(row.user)).email).toBe(row.user.email)
    expect(MeSchema.parse(asJson(row)).organization.slug).toBe('demo')
  }
})

it('project rows are valid Project values, active or archived', async () => {
  const [active, archived] = await withDb(database.url, async (db) => {
    const [before] = await db.select().from(projects)
    const [after] = await db.update(projects).set({ archivedAt: new Date() }).returning()
    return [before!, after!]
  })
  expect(ProjectSchema.parse(asJson(active))).toMatchObject({ key: 'DEMO', settings: {}, archivedAt: null })
  expect(ProjectSchema.parse(asJson(archived)).archivedAt).toBe(archived!.archivedAt!.toISOString())
})

it('membership rows are valid Member values', async () => {
  const rows = await withDb(database.url, (db) =>
    db
      .select({ user: users, role: projectMembers.role, createdAt: projectMembers.createdAt })
      .from(projectMembers)
      .innerJoin(users, eq(projectMembers.userId, users.id)),
  )
  expect(rows.map((row) => MemberSchema.parse(asJson(row)).role).sort()).toEqual(['developer', 'owner'])
})
