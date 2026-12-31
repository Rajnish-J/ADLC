import { ApiErrorSchema, MeSchema, ProjectDetailsSchema, type OrgRole, type ProjectRole } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { buildApp } from '../app.js'
import { createAccessToken } from '../auth/tokens.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { auditLog, organizations, projectMembers, projects, users } from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { updateProject } from './service.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let db: ReturnType<typeof openDb>['db']
let app: ReturnType<typeof buildApp>
let organization: typeof organizations.$inferSelect
let projectId: string

beforeAll(async () => {
  database = await createTestDatabase()
  connection = openDb(database.url)
  db = connection.db
  await runMigrations(db)
  const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
  organization = org!
  app = buildApp({ db, publicKeys: [], issuer: 'http://localhost:3000' })
})
afterAll(async () => {
  await app?.close()
  await connection?.close()
  await database?.drop()
})
beforeEach(async () => {
  await db.delete(projects)
  await db.delete(users)
  const [project] = await db
    .insert(projects)
    .values({ orgId: organization.id, key: 'DEMO', name: 'Demo', description: 'Old' })
    .returning()
  projectId = project!.id
})

async function person(role: ProjectRole | null, orgRole: OrgRole = 'member') {
  const [user] = await db
    .insert(users)
    .values({ orgId: organization.id, email: 'ada@example.com', displayName: 'Ada', orgRole })
    .returning()
  if (role) await db.insert(projectMembers).values({ projectId, userId: user!.id, role })
  const actor = { userId: user!.id, orgId: organization.id, authMethod: 'session' } as const
  const { token } = await createAccessToken(db, actor, { name: 'Test', expiresInDays: 30 })
  const call = (method: 'GET' | 'PATCH', payload?: object, key = 'DEMO') =>
    app.inject({
      method,
      url: `/api/v1/projects/${key}`,
      headers: { authorization: `Bearer ${token}` },
      ...(payload ? { payload } : {}),
    })
  return { me: MeSchema.parse({ user, organization }), call }
}

const stored = async () => (await db.select().from(projects).where(eq(projects.id, projectId)))[0]!
const audit = () => db.select().from(auditLog).where(eq(auditLog.projectId, projectId))

it.each<[ProjectRole | null, OrgRole, number]>([
  [null, 'org_admin', 200],
  ['owner', 'member', 200],
  ['lead', 'member', 403],
  ['developer', 'member', 403],
  ['viewer', 'member', 403],
  [null, 'member', 404],
])('role %s, org role %s: a change answers %i', async (role, orgRole, status) => {
  const { me, call } = await person(role, orgRole)
  const read = await call('GET')
  expect(read.statusCode).toBe(status === 404 ? 404 : 200)
  if (status !== 404) expect(ProjectDetailsSchema.parse(read.json())).toMatchObject({ project: { key: 'DEMO' }, role })

  const response = await call('PATCH', { name: 'New' })
  expect(response.statusCode).toBe(status)
  expect((await stored()).name).toBe(status === 200 ? 'New' : 'Demo')
  expect(await audit()).toHaveLength(status === 200 ? 1 : 0)
  if (status === 200) return

  expect(ApiErrorSchema.strict().parse(response.json()).error).toBe(status === 403 ? 'forbidden' : 'not_found')
  // The service refuses on its own, whoever calls it.
  const direct = updateProject(db, { me, authMethod: 'session' }, 'DEMO', { name: 'New' })
  await expect(direct).rejects.toMatchObject({ statusCode: status })
  expect((await stored()).name).toBe('Demo')
})

it('changes only what is sent, and records what it replaced', async () => {
  const { me, call } = await person('owner')
  const response = await call('PATCH', { description: 'New' })
  expect(ProjectDetailsSchema.parse(response.json()).project).toMatchObject({ name: 'Demo', description: 'New' })
  // Sending the same again changes and records nothing.
  expect((await call('PATCH', { description: 'New' })).statusCode).toBe(200)
  expect(await audit()).toMatchObject([
    {
      actorId: me.user.id,
      action: 'project.updated',
      targetId: projectId,
      before: { description: 'Old' },
      after: { description: 'New', authMethod: 'token' },
      client: 'api',
    },
  ])
})

it('refuses bad input and callers who are not signed in', async () => {
  const { call } = await person('owner')
  for (const payload of [{}, { name: '' }, { name: 'New', key: 'NEW' }]) {
    expect((await call('PATCH', payload)).statusCode).toBe(400)
  }
  expect(
    (await app.inject({ method: 'PATCH', url: '/api/v1/projects/DEMO', payload: { name: 'New' } })).statusCode,
  ).toBe(401)
  expect((await stored()).name).toBe('Demo')
})
