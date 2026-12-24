import { ApiErrorSchema, MyProfileSchema, PERMISSIONS, type OrgRole } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { buildApp } from '../app.js'
import { createAccessToken } from '../auth/tokens.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { auditLog, organizations, users } from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let db: ReturnType<typeof openDb>['db']
let app: ReturnType<typeof buildApp>
let orgId: string

beforeAll(async () => {
  database = await createTestDatabase()
  connection = openDb(database.url)
  db = connection.db
  await runMigrations(db)
  const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
  orgId = org!.id
  app = buildApp({ db, publicKeys: [], issuer: 'http://localhost:3000' })
})
afterAll(async () => {
  await app?.close()
  await connection?.close()
  await database?.drop()
})
beforeEach(async () => {
  await db.delete(users)
})

async function person(name = 'ada', orgRole: OrgRole = 'member') {
  const [user] = await db
    .insert(users)
    .values({ orgId, email: `${name}@example.com`, displayName: name, orgRole })
    .returning()
  const actor = { userId: user!.id, orgId, authMethod: 'session' } as const
  const { token } = await createAccessToken(db, actor, { name: 'Test', expiresInDays: 30 })
  const call = (method: 'GET' | 'PATCH', payload?: object) =>
    app.inject({
      method,
      url: '/api/v1/me',
      headers: { authorization: `Bearer ${token}` },
      ...(payload ? { payload } : {}),
    })
  return { id: user!.id, call }
}

const stored = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0]!
/** Audit entries are never deleted, so each test reads only its own user's. */
const changes = async (id: string) =>
  (await db.select().from(auditLog).where(eq(auditLog.actorId, id)).orderBy(auditLog.id)).filter(
    (entry) => entry.action === 'user.profile_updated',
  )

it.each<[OrgRole, readonly string[]]>([
  ['member', []],
  ['org_admin', PERMISSIONS],
])('tells an %s who they are and what they may do', async (orgRole, capabilities) => {
  const ada = await person('ada', orgRole)
  const response = await ada.call('GET')
  expect(response.statusCode).toBe(200)
  expect(MyProfileSchema.parse(response.json())).toMatchObject({
    user: { id: ada.id, displayName: 'ada', orgRole },
    organization: { id: orgId },
    capabilities,
    preferences: {},
  })
})

it('changes the own name and merges preferences, and nobody else', async () => {
  const ada = await person('ada')
  const bob = await person('bob')

  const first = await ada.call('PATCH', { displayName: ' Ada L. ', preferences: { theme: 'dark', size: 1 } })
  expect(first.statusCode).toBe(200)
  expect(MyProfileSchema.parse(first.json())).toMatchObject({
    user: { displayName: 'Ada L.' },
    preferences: { theme: 'dark', size: 1 },
  })

  const second = await ada.call('PATCH', { preferences: { size: null, panel: { open: true } } })
  expect(second.json()).toMatchObject({ preferences: { theme: 'dark', panel: { open: true } } })
  expect((await stored(ada.id)).preferences).toEqual({ theme: 'dark', panel: { open: true } })
  expect((await ada.call('GET')).json()).toEqual(second.json())
  expect(await stored(bob.id)).toMatchObject({ displayName: 'bob', preferences: {} })

  // The entries name what changed, never the values.
  expect((await changes(ada.id)).map((entry) => entry.after)).toEqual([
    { fields: ['displayName', 'preferences'], authMethod: 'token' },
    { fields: ['preferences'], authMethod: 'token' },
  ])
})

it('records nothing when nothing changes', async () => {
  const ada = await person()
  expect((await ada.call('PATCH', { displayName: 'ada', preferences: { missing: null } })).statusCode).toBe(200)
  expect(await changes(ada.id)).toEqual([])
})

it('refuses a change that is not valid, or too large once merged', async () => {
  const ada = await person()
  const half = 'a'.repeat(9000)
  expect((await ada.call('PATCH', { preferences: { one: half } })).statusCode).toBe(200)

  for (const body of [{}, { orgRole: 'org_admin' }, { preferences: { two: half } }]) {
    const response = await ada.call('PATCH', body)
    expect(response.statusCode).toBe(400)
    expect(ApiErrorSchema.parse(response.json()).error).toBe('invalid_request')
  }
  expect(await stored(ada.id)).toMatchObject({ orgRole: 'member', preferences: { one: half } })
})

it('answers 401 without a bearer', async () => {
  expect((await app.inject({ url: '/api/v1/me' })).statusCode).toBe(401)
  const patch = await app.inject({ method: 'PATCH', url: '/api/v1/me', payload: { displayName: 'x' } })
  expect(patch.statusCode).toBe(401)
})
