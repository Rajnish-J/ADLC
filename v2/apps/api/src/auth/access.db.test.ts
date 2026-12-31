import { ApiErrorSchema, MeSchema, PROJECT_ROLES, type Me, type OrgRole, type ProjectRole } from '@adlc/contracts'
import { and, eq } from 'drizzle-orm'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { organizations, projectMembers, projects, users } from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { sendError } from '../errors.js'
import { assertCan, loadProjectAccess } from './access.js'
import { createAccessToken } from './tokens.js'
import { requireUser } from './bearer.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let db: ReturnType<typeof openDb>['db']
let app: FastifyInstance
let organization: typeof organizations.$inferSelect
let otherOrganization: typeof organizations.$inferSelect
let project: typeof projects.$inferSelect

/** Stands in for the services of #20 to #26: the check is in the service, and the route has none. */
const rename = (me: Me, key: string, name: string) =>
  db.transaction(async (tx) => {
    const access = await loadProjectAccess(tx, me, key)
    assertCan(access.actor, 'project.update')
    await tx.update(projects).set({ name }).where(eq(projects.id, access.project.id))
  })

beforeAll(async () => {
  database = await createTestDatabase()
  connection = openDb(database.url)
  db = connection.db
  await runMigrations(db)
  const rows = await db
    .insert(organizations)
    .values([
      { name: 'Test', slug: 'test' },
      { name: 'Other', slug: 'other' },
    ])
    .returning()
  organization = rows[0]!
  otherOrganization = rows[1]!

  app = Fastify()
  app.setErrorHandler(sendError)
  app.addHook('onRequest', requireUser({ db, publicKeys: [], issuer: 'http://localhost:3000' }))
  app.put<{ Params: { key: string } }>('/projects/:key', async (request, reply) => {
    await rename(request.me!, request.params.key, 'Renamed')
    return reply.code(204).send()
  })
})
afterAll(async () => {
  await app?.close()
  await connection?.close()
  await database?.drop()
})
beforeEach(async () => {
  await db.delete(projects)
  await db.delete(users)
  const [row] = await db.insert(projects).values({ orgId: organization.id, key: 'DEMO', name: 'Demo' }).returning()
  project = row!
})

async function person(
  role: ProjectRole | null,
  { orgRole = 'member', org = organization }: { orgRole?: OrgRole; org?: typeof organization } = {},
): Promise<Me> {
  const [user] = await db
    .insert(users)
    .values({ orgId: org.id, email: 'ada@example.com', displayName: 'Ada', orgRole })
    .returning()
  if (role) await db.insert(projectMembers).values({ projectId: project.id, userId: user!.id, role })
  return MeSchema.parse({ user, organization: org })
}

const projectName = async () => (await db.select().from(projects).where(eq(projects.id, project.id)))[0]!.name

const NOT_FOUND = { statusCode: 404, code: 'not_found' }

it.each(PROJECT_ROLES)('gives a member their role: %s', async (role) => {
  const me = await person(role)
  const access = await loadProjectAccess(db, me, 'demo')
  expect(access.project.id).toBe(project.id)
  expect(access.actor).toEqual({ userId: me.user.id, orgRole: 'member', projectRole: role })
})

it('lets an org admin in without a membership', async () => {
  const access = await loadProjectAccess(db, await person(null, { orgRole: 'org_admin' }), 'DEMO')
  expect(access.actor).toMatchObject({ orgRole: 'org_admin', projectRole: null })
})

it('does not take the role of another member', async () => {
  const [other] = await db
    .insert(users)
    .values({ orgId: organization.id, email: 'owner@example.com', displayName: 'Owner' })
    .returning()
  await db.insert(projectMembers).values({ projectId: project.id, userId: other!.id, role: 'owner' })
  const viewer = await person('viewer')
  expect((await loadProjectAccess(db, viewer, 'DEMO')).actor.projectRole).toBe('viewer')
})

it('answers someone outside the project as if it did not exist', async () => {
  const me = await person(null)
  const hidden = await loadProjectAccess(db, me, 'DEMO').catch((error: unknown) => error)
  const missing = await loadProjectAccess(db, me, 'NOPE').catch((error: unknown) => error)
  expect(hidden).toMatchObject(NOT_FOUND)
  expect(hidden).toEqual(missing)
})

it('keeps an org admin out of other organizations', async () => {
  const me = await person(null, { orgRole: 'org_admin', org: otherOrganization })
  await expect(loadProjectAccess(db, me, 'DEMO')).rejects.toMatchObject(NOT_FOUND)
})

it('does not find an archived project', async () => {
  await db.update(projects).set({ archivedAt: new Date() })
  await expect(loadProjectAccess(db, await person('owner'), 'DEMO')).rejects.toMatchObject(NOT_FOUND)
})

it.each([
  ['owner', true],
  ['lead', false],
  ['developer', false],
  ['viewer', false],
] as const)('checks inside the service, without a route, as %s: %s', async (role, allowed) => {
  const change = rename(await person(role), 'DEMO', 'Renamed')
  if (allowed) await change
  else await expect(change).rejects.toMatchObject({ statusCode: 403, code: 'forbidden' })
  expect(await projectName()).toBe(allowed ? 'Renamed' : 'Demo')
})

it('answers 403 with the shared error body, and follows a role change on the next request', async () => {
  const me = await person('viewer')
  const actor = { userId: me.user.id, orgId: organization.id, authMethod: 'session' } as const
  const { token } = await createAccessToken(db, actor, { name: 'Test', expiresInDays: 30 })
  const put = () => app.inject({ method: 'PUT', url: '/projects/DEMO', headers: { authorization: `Bearer ${token}` } })

  const refused = await put()
  expect(refused.statusCode).toBe(403)
  expect(ApiErrorSchema.strict().parse(refused.json()).error).toBe('forbidden')
  expect(await projectName()).toBe('Demo')

  await db
    .update(projectMembers)
    .set({ role: 'owner' })
    .where(and(eq(projectMembers.projectId, project.id), eq(projectMembers.userId, me.user.id)))
  expect((await put()).statusCode).toBe(204)
  expect(await projectName()).toBe('Renamed')
})
