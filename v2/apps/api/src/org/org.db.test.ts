import { generateKeyPairSync } from 'node:crypto'
import {
  ApiErrorSchema,
  MeSchema,
  OrgMembersSchema,
  OrgSettingsSchema,
  UserSchema,
  type OrgRole,
} from '@adlc/contracts'
import { and, eq } from 'drizzle-orm'
import { importJWK, SignJWT } from 'jose'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { buildApp } from '../app.js'
import { createSession, hashSessionId } from '../auth/sessions.js'
import { createAccessToken } from '../auth/tokens.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { auditLog, organizationEmailDomains, organizations, sessions, users } from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { getOrgSettings, setOrgRole, updateOrgSettings } from './service.js'

const ISSUER = 'http://localhost:3000'

const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
const publicKey = { kty: 'OKP', crv: 'Ed25519', kid: 'k', x: x! } as const

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let db: ReturnType<typeof openDb>['db']
let app: ReturnType<typeof buildApp>
let organization: typeof organizations.$inferSelect
let other: typeof organizations.$inferSelect

beforeAll(async () => {
  database = await createTestDatabase()
  connection = openDb(database.url)
  db = connection.db
  await runMigrations(db)
  const [first, second] = await db
    .insert(organizations)
    .values([
      { name: 'Test', slug: 'test' },
      { name: 'Other', slug: 'other' },
    ])
    .returning()
  organization = first!
  other = second!
  app = buildApp({ db, publicKeys: [publicKey], issuer: ISSUER })
})
afterAll(async () => {
  await app?.close()
  await connection?.close()
  await database?.drop()
})
beforeEach(async () => {
  await db.delete(users)
  await db.delete(organizationEmailDomains)
  await db.update(organizations).set({ name: 'Test' }).where(eq(organizations.id, organization.id))
})

async function bearer(userId: string) {
  const sid = hashSessionId(await createSession(db, userId))
  const now = Math.floor(Date.now() / 1000)
  const jwt = await new SignJWT({ sub: userId, sid })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'adlc+jwt', kid: 'k' })
    .setIssuer(ISSUER)
    .setAudience('adlc-api')
    .setIssuedAt(now)
    .setExpirationTime(now + 300)
    .sign(await importJWK({ ...publicKey, d: d! }, 'EdDSA'))
  return `Bearer ${jwt}`
}

async function person(name: string, orgRole: OrgRole = 'member', values: Partial<typeof users.$inferInsert> = {}) {
  const [user] = await db
    .insert(users)
    .values({ orgId: organization.id, email: `${name}@example.com`, displayName: name, orgRole, ...values })
    .returning()
  const session = await bearer(user!.id)
  const actor = { userId: user!.id, orgId: user!.orgId, authMethod: 'session' } as const
  const { token } = await createAccessToken(db, actor, { name: 'Test', expiresInDays: 30 })
  const request = (authorization: string) => (method: 'GET' | 'PATCH', url: string, payload?: object) =>
    app.inject({ method, url: `/api/v1/org${url}`, headers: { authorization }, ...(payload ? { payload } : {}) })
  const caller = { me: MeSchema.parse({ user, organization }), authMethod: 'session' } as const
  return { id: user!.id, caller, call: request(session), withToken: request(`Bearer ${token}`) }
}

const roleOf = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0]!.orgRole
const domains = async (orgId = organization.id) =>
  (await db.select().from(organizationEmailDomains).where(eq(organizationEmailDomains.orgId, orgId)))
    .map((row) => row.domain)
    .sort()
/** Audit entries are never deleted, so each test reads only its own user's. */
const changes = (actorId: string, action: string) =>
  db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.actorId, actorId), eq(auditLog.action, action)))
    .orderBy(auditLog.id)
const error = (response: { json: () => unknown }) => ApiErrorSchema.parse(response.json()).error

it('lists the people of the organization to any member, by name', async () => {
  const bob = await person('bob')
  await person('ada', 'org_admin')
  await person('gone', 'member', { deletedAt: new Date() })
  await person('eve', 'member', { orgId: other.id })

  for (const call of [bob.call, bob.withToken]) {
    const response = await call('GET', '/members')
    expect(response.statusCode).toBe(200)
    expect(OrgMembersSchema.parse(response.json()).users.map((user) => user.displayName)).toEqual(['ada', 'bob'])
  }
})

it('keeps settings and roles to org admins, also without the routes', async () => {
  const bob = await person('bob')
  const ada = await person('ada', 'org_admin')

  for (const response of [
    await bob.call('GET', '/settings'),
    await bob.call('PATCH', '/settings', { name: 'Mine' }),
    await bob.call('PATCH', `/members/${bob.id}`, { orgRole: 'org_admin' }),
  ]) {
    expect(response.statusCode).toBe(403)
    expect(error(response)).toBe('forbidden')
  }
  const refused = { statusCode: 403 }
  await expect(getOrgSettings(db, bob.caller.me)).rejects.toMatchObject(refused)
  await expect(updateOrgSettings(db, bob.caller, { name: 'Mine' })).rejects.toMatchObject(refused)
  await expect(setOrgRole(db, bob.caller, ada.id, 'member')).rejects.toMatchObject(refused)
  expect(await roleOf(bob.id)).toBe('member')
  expect(await roleOf(ada.id)).toBe('org_admin')
})

it('lets an admin read with a token, but change only when signed in', async () => {
  const ada = await person('ada', 'org_admin')
  const bob = await person('bob')

  expect((await ada.withToken('GET', '/settings')).statusCode).toBe(200)
  for (const response of [
    await ada.withToken('PATCH', '/settings', { name: 'Mine' }),
    await ada.withToken('PATCH', `/members/${bob.id}`, { orgRole: 'org_admin' }),
  ]) {
    expect(response.statusCode).toBe(403)
    expect(error(response)).toBe('session_required')
  }
  expect(await roleOf(bob.id)).toBe('member')
})

it('renames the organization and replaces its domains, and records it once', async () => {
  const ada = await person('ada', 'org_admin')
  const change = { name: 'Acme', emailDomains: ['B.example', 'a.example'] }

  const response = await ada.call('PATCH', '/settings', change)
  expect(response.statusCode).toBe(200)
  const saved = OrgSettingsSchema.parse(response.json())
  expect(saved).toMatchObject({ organization: { name: 'Acme' }, emailDomains: ['a.example', 'b.example'] })
  expect((await ada.call('GET', '/settings')).json()).toEqual(saved)

  // The same again changes nothing.
  expect((await ada.call('PATCH', '/settings', change)).json()).toEqual(saved)
  expect((await ada.call('PATCH', '/settings', { emailDomains: ['b.example'] })).statusCode).toBe(200)
  expect(await domains()).toEqual(['b.example'])

  const entries = await changes(ada.id, 'organization.updated')
  expect(entries.map(({ before, after }) => ({ before, after }))).toEqual([
    {
      before: { name: 'Test', emailDomains: [] },
      after: { name: 'Acme', emailDomains: ['a.example', 'b.example'], authMethod: 'session' },
    },
    {
      before: { emailDomains: ['a.example', 'b.example'] },
      after: { emailDomains: ['b.example'], authMethod: 'session' },
    },
  ])
})

it('refuses to add a public mail provider, but keeps one that is already there', async () => {
  const ada = await person('ada', 'org_admin')
  const refused = await ada.call('PATCH', '/settings', { name: 'Acme', emailDomains: ['gmail.com'] })
  expect(refused.statusCode).toBe(400)
  expect(error(refused)).toBe('invalid_request')
  expect((await ada.call('GET', '/settings')).json()).toMatchObject({ organization: { name: 'Test' } })

  await db.insert(organizationEmailDomains).values({ domain: 'gmail.com', orgId: organization.id })
  const kept = await ada.call('PATCH', '/settings', { emailDomains: ['gmail.com', 'a.example'] })
  expect(kept.statusCode).toBe(200)
  expect(await domains()).toEqual(['a.example', 'gmail.com'])
})

it('refuses a domain of another organization and changes nothing', async () => {
  const ada = await person('ada', 'org_admin')
  await db.insert(organizationEmailDomains).values([
    { domain: 'mine.example', orgId: organization.id },
    { domain: 'taken.example', orgId: other.id },
  ])

  const response = await ada.call('PATCH', '/settings', { emailDomains: ['taken.example'] })
  expect(response.statusCode).toBe(409)
  expect(error(response)).toBe('domain_taken')
  expect(await domains()).toEqual(['mine.example'])
  expect(await domains(other.id)).toEqual(['taken.example'])
})

it('changes org roles and keeps at least one admin', async () => {
  const ada = await person('ada', 'org_admin')
  const bob = await person('bob')
  await person('gone', 'org_admin', { deletedAt: new Date() })

  const alone = await ada.call('PATCH', `/members/${ada.id}`, { orgRole: 'member' })
  expect(alone.statusCode).toBe(409)
  expect(error(alone)).toBe('last_admin')

  const promoted = await ada.call('PATCH', `/members/${bob.id}`, { orgRole: 'org_admin' })
  expect(UserSchema.parse(promoted.json())).toMatchObject({ id: bob.id, orgRole: 'org_admin' })
  expect((await ada.call('PATCH', `/members/${ada.id}`, { orgRole: 'member' })).statusCode).toBe(200)
  // The session with the old role has ended. A token stays, and the new role counts for it at once.
  expect((await ada.call('GET', '/settings')).statusCode).toBe(401)
  expect((await ada.withToken('GET', '/settings')).statusCode).toBe(403)

  expect((await changes(ada.id, 'user.org_role_changed')).map((entry) => entry.targetId)).toEqual([bob.id, ada.id])
})

it('ends every session of a person whose role changes, and only theirs', async () => {
  const ada = await person('ada', 'org_admin')
  const bob = await person('bob')
  await createSession(db, bob.id)
  const live = async (userId: string) =>
    (await db.select().from(sessions).where(eq(sessions.userId, userId))).filter((row) => !row.revokedAt).length
  expect(await live(bob.id)).toBe(2)

  // The role they already have is not a change.
  expect((await ada.call('PATCH', `/members/${bob.id}`, { orgRole: 'member' })).statusCode).toBe(200)
  expect(await live(bob.id)).toBe(2)

  expect((await ada.call('PATCH', `/members/${bob.id}`, { orgRole: 'org_admin' })).statusCode).toBe(200)
  expect(await live(bob.id)).toBe(0)
  expect((await bob.call('GET', '/members')).statusCode).toBe(401)
  expect((await ada.call('GET', '/members')).statusCode).toBe(200)
})

it('never leaves the organization without an admin when two demote each other', async () => {
  const ada = await person('ada', 'org_admin')
  const bob = await person('bob', 'org_admin')

  const results = await Promise.allSettled([
    setOrgRole(db, ada.caller, bob.id, 'member'),
    setOrgRole(db, bob.caller, ada.id, 'member'),
  ])

  expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect([await roleOf(ada.id), await roleOf(bob.id)].sort()).toEqual(['member', 'org_admin'])
})

it('does not find people of other organizations, deleted ones or bad ids', async () => {
  const ada = await person('ada', 'org_admin')
  const gone = await person('gone', 'member', { deletedAt: new Date() })
  const [eve] = await db
    .insert(users)
    .values({ orgId: other.id, email: 'eve@example.com', displayName: 'eve' })
    .returning()

  for (const id of [eve!.id, gone.id, 'not-an-id']) {
    const response = await ada.call('PATCH', `/members/${id}`, { orgRole: 'org_admin' })
    expect(response.statusCode).toBe(404)
  }
  expect(await roleOf(eve!.id)).toBe('member')
})
