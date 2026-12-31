// Contract tests of the members of a project.
import {
  ApiErrorSchema,
  MemberListSchema,
  MemberSchema,
  MeSchema,
  PROJECT_ROLES,
  type OrgRole,
  type ProjectRole,
} from '@adlc/contracts'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { buildApp } from '../app.js'
import { createAccessToken } from '../auth/tokens.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { auditLog, organizations, projectMembers, projects, users } from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { addMember, removeMember, updateMember } from './service.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let db: ReturnType<typeof openDb>['db']
let app: ReturnType<typeof buildApp>
let organization: typeof organizations.$inferSelect
let otherOrganization: typeof organizations.$inferSelect
let projectId: string
let people = 0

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
  app = buildApp({ db, publicKeys: [], issuer: 'http://localhost:3000' })
})
afterAll(async () => {
  await app?.close()
  await connection?.close()
  await database?.drop()
})
beforeEach(async () => {
  await db.delete(projects)
  const [project] = await db.insert(projects).values({ orgId: organization.id, key: 'DEMO', name: 'Demo' }).returning()
  projectId = project!.id
})

async function person(
  role: ProjectRole | null,
  { orgRole = 'member' as OrgRole, org = organization, name = 'P', deleted = false } = {},
) {
  people += 1
  const email = `p${people}@example.com`
  const [user] = await db.insert(users).values({ orgId: org.id, email, displayName: name, orgRole }).returning()
  const id = user!.id
  if (role) await db.insert(projectMembers).values({ projectId, userId: id, role })
  const actor = { userId: id, orgId: org.id, authMethod: 'session' } as const
  const { token } = await createAccessToken(db, actor, { name: 'Test', expiresInDays: 30 })
  if (deleted) await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, id))
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path = '', payload?: object) =>
    app.inject({
      method,
      url: `/api/v1/projects/DEMO/members${path}`,
      headers: { authorization: `Bearer ${token}` },
      ...(payload ? { payload } : {}),
    })
  const caller = { me: MeSchema.parse({ user, organization: org }), authMethod: 'session' } as const
  return { id, email, caller, call }
}

const errorOf = (response: { json: () => unknown }) => ApiErrorSchema.strict().parse(response.json()).error
const roleOf = async (userId: string) => {
  const [found] = await db
    .select()
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)))
  return found?.role ?? null
}
const audit = () => db.select().from(auditLog).where(eq(auditLog.projectId, projectId)).orderBy(auditLog.id)

it('lists the members by name for every member, without deleted accounts', async () => {
  const zoe = await person('owner', { name: 'Zoe' })
  const amy = await person('viewer', { name: 'Amy' })
  await person('developer', { name: 'Gone', deleted: true })

  const response = await amy.call('GET')
  expect(response.statusCode).toBe(200)
  expect(MemberListSchema.parse(response.json()).members).toMatchObject([
    { user: { id: amy.id }, role: 'viewer' },
    { user: { id: zoe.id, email: zoe.email }, role: 'owner' },
  ])
  const outsider = await (await person(null)).call('GET')
  expect([outsider.statusCode, errorOf(outsider)]).toEqual([404, 'not_found'])
})

it('adds, changes and removes a member, and records each without the email', async () => {
  const owner = await person('owner')
  const ada = await person(null, { name: 'Ada' })

  const added = await owner.call('POST', '', { email: ` ${ada.email.toUpperCase()} `, role: 'viewer' })
  expect(added.statusCode).toBe(201)
  expect(MemberSchema.parse(added.json())).toMatchObject({ user: { id: ada.id }, role: 'viewer' })

  const changed = await owner.call('PATCH', `/${ada.id}`, { role: 'lead' })
  expect(changed.statusCode).toBe(200)
  expect(MemberSchema.parse(changed.json()).role).toBe('lead')
  // The same role again changes and records nothing.
  expect((await owner.call('PATCH', `/${ada.id}`, { role: 'lead' })).statusCode).toBe(200)

  const removed = await owner.call('DELETE', `/${ada.id}`)
  expect([removed.statusCode, removed.body]).toEqual([204, ''])
  expect(await roleOf(ada.id)).toBeNull()

  const entries = await audit()
  expect(entries).toMatchObject([
    { action: 'member.added', before: null, after: { role: 'viewer', authMethod: 'token' } },
    { action: 'member.role_changed', before: { role: 'viewer' }, after: { role: 'lead', authMethod: 'token' } },
    { action: 'member.removed', before: { role: 'lead', authMethod: 'token' }, after: null },
  ])
  for (const entry of entries) expect(entry).toMatchObject({ actorId: owner.id, targetType: 'user', targetId: ada.id })
  expect(JSON.stringify(entries)).not.toContain(ada.email)
})

it.each<[ProjectRole, ProjectRole[]]>([
  ['owner', ['owner', 'lead', 'developer', 'viewer']],
  ['lead', ['developer', 'viewer']],
  ['developer', []],
  ['viewer', []],
])('a %s may give and take away only these roles: %j', async (actorRole, allowed) => {
  // A second owner, so that the rule of the last one does not get in the way.
  await person('owner')
  const actor = await person(actorRole)
  for (const role of PROJECT_ROLES) {
    const may = allowed.includes(role)
    const expected = (status: number) => (may ? status : 403)

    const newcomer = await person(null)
    const add = await actor.call('POST', '', { email: newcomer.email, role })
    expect(add.statusCode).toBe(expected(201))
    expect(await roleOf(newcomer.id)).toBe(may ? role : null)

    const member = await person(role)
    const remove = await actor.call('DELETE', `/${member.id}`)
    expect(remove.statusCode).toBe(expected(204))
    expect(await roleOf(member.id)).toBe(may ? null : role)

    if (!may) {
      expect([errorOf(add), errorOf(remove)]).toEqual(['forbidden', 'forbidden'])
      const direct = addMember(db, actor.caller, 'DEMO', { email: newcomer.email, role })
      await expect(direct).rejects.toMatchObject({ statusCode: 403 })
      await expect(removeMember(db, actor.caller, 'DEMO', member.id)).rejects.toMatchObject({ statusCode: 403 })
    }
  }
})

it('does not let a lead change someone above their reach, in either direction', async () => {
  const lead = await person('lead')
  const developer = await person('developer')
  const owner = await person('owner')
  for (const [userId, role] of [
    [developer.id, 'lead'],
    [owner.id, 'viewer'],
  ] as const) {
    const response = await lead.call('PATCH', `/${userId}`, { role })
    expect([response.statusCode, errorOf(response)]).toEqual([403, 'forbidden'])
    await expect(updateMember(db, lead.caller, 'DEMO', userId, { role })).rejects.toMatchObject({ statusCode: 403 })
  }
  expect([await roleOf(developer.id), await roleOf(owner.id)]).toEqual(['developer', 'owner'])
  expect((await lead.call('PATCH', `/${developer.id}`, { role: 'viewer' })).statusCode).toBe(200)
})

it('keeps the last owner, whoever asks', async () => {
  const owner = await person('owner')
  // A deleted account does not count as an owner.
  await person('owner', { deleted: true })
  const admin = await person(null, { orgRole: 'org_admin' })
  for (const actor of [owner, admin]) {
    for (const response of [
      await actor.call('PATCH', `/${owner.id}`, { role: 'lead' }),
      await actor.call('DELETE', `/${owner.id}`),
    ]) {
      expect([response.statusCode, errorOf(response)]).toEqual([409, 'last_owner'])
    }
  }
  expect(await roleOf(owner.id)).toBe('owner')
  expect(await audit()).toEqual([])
})

it('keeps an owner when two owners leave at the same time', async () => {
  const first = await person('owner')
  const second = await person('owner')
  const statuses = await Promise.all([first.call('DELETE', `/${first.id}`), second.call('DELETE', `/${second.id}`)])
  expect(statuses.map((response) => response.statusCode).sort()).toEqual([204, 409])
})

it('finds only users of the organization and members of the project', async () => {
  const owner = await person('owner')
  const outsider = await person(null)
  const stranger = await person(null, { org: otherOrganization })
  const gone = await person(null, { deleted: true })

  for (const email of ['nobody@example.com', stranger.email, gone.email]) {
    const response = await owner.call('POST', '', { email, role: 'viewer' })
    expect([response.statusCode, errorOf(response)]).toEqual([404, 'not_found'])
  }
  for (const userId of [outsider.id, 'not-a-uuid']) {
    expect((await owner.call('PATCH', `/${userId}`, { role: 'viewer' })).statusCode).toBe(404)
    expect((await owner.call('DELETE', `/${userId}`)).statusCode).toBe(404)
  }
  expect(await audit()).toEqual([])
})

it('refuses a second membership, and bad input', async () => {
  const owner = await person('owner')
  const viewer = await person('viewer')
  const again = await owner.call('POST', '', { email: viewer.email, role: 'lead' })
  expect([again.statusCode, errorOf(again)]).toEqual([409, 'already_member'])
  expect(await roleOf(viewer.id)).toBe('viewer')

  for (const payload of [{}, { email: 'nope', role: 'viewer' }, { email: viewer.email, role: 'org_admin' }]) {
    expect((await owner.call('POST', '', payload)).statusCode).toBe(400)
  }
  expect((await owner.call('PATCH', `/${viewer.id}`, { role: 'boss' })).statusCode).toBe(400)
})
