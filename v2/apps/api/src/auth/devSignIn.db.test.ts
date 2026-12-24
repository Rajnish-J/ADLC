import { generateKeyPairSync } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { importJWK, SignJWT } from 'jose'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { buildApp } from '../app.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { auditLog, sessions, users } from '../db/schema.js'
import { seed, SEEDED_USER_EMAILS } from '../db/seed.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { hashSessionId } from './sessions.js'

const ISSUER = 'http://localhost:3000'
const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
const publicKey = { kty: 'OKP', crv: 'Ed25519', kid: 'k', x: x! } as const

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let db: ReturnType<typeof openDb>['db']
let app: ReturnType<typeof buildApp>

beforeAll(async () => {
  database = await createTestDatabase()
  connection = openDb(database.url)
  db = connection.db
  await runMigrations(db)
  await seed(db)
  app = buildApp({ db, publicKeys: [publicKey], issuer: ISSUER, devSignIn: true })
})
afterAll(async () => {
  await app?.close()
  await connection?.close()
  await database?.drop()
})

async function bearer(audience: string, claims: Record<string, unknown> = {}) {
  const token = await new SignJWT(claims)
    .setProtectedHeader({ alg: 'EdDSA', typ: 'adlc+jwt', kid: 'k' })
    .setIssuer(ISSUER)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('60s')
    .sign(await importJWK({ ...publicKey, d: d! }, 'EdDSA'))
  return { authorization: `Bearer ${token}` }
}

const listUsers = async () => app.inject({ url: '/internal/auth/dev-users', headers: await bearer('adlc-api-auth') })

const signInAs = async (userId: string) =>
  app.inject({
    method: 'POST',
    url: '/internal/auth/dev-sign-in',
    headers: await bearer('adlc-api-auth'),
    payload: { userId },
  })

const userByEmail = async (email: string) => (await db.select().from(users).where(eq(users.email, email)))[0]!

it('lists the seeded users and nobody else', async () => {
  const [admin] = await db.select().from(users).limit(1)
  await db.insert(users).values({ orgId: admin!.orgId, email: 'real@example.com', displayName: 'Real Person' })
  const { users: listed } = (await listUsers()).json()
  expect(listed.map((user: { email: string }) => user.email)).toEqual([...SEEDED_USER_EMAILS].sort())
})

it('creates a session that the API accepts like any other', async () => {
  const user = await userByEmail('developer@adlc.local')
  const response = await signInAs(user.id)
  expect(response.statusCode).toBe(200)
  const sid = hashSessionId(response.json().sessionId)
  const me = await app.inject({ url: '/api/v1/me', headers: await bearer('adlc-api', { sub: user.id, sid }) })
  expect([me.statusCode, me.json().user.email]).toEqual([200, 'developer@adlc.local'])
  expect(await db.select().from(auditLog).where(eq(auditLog.actorId, user.id))).toMatchObject([
    { action: 'user.signed_in', targetId: user.id, after: { provider: 'dev', outcome: 'returning' }, client: 'web' },
  ])
})

it('refuses a user who was not seeded, or was deleted', async () => {
  const before = await db.select().from(sessions)
  const real = await userByEmail('real@example.com')
  expect((await signInAs(real.id)).statusCode).toBe(403)
  const owner = await userByEmail('owner@adlc.local')
  await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, owner.id))
  expect((await signInAs(owner.id)).statusCode).toBe(403)
  expect(await db.select().from(sessions)).toHaveLength(before.length)
})

it('answers only the web app', async () => {
  expect((await app.inject({ url: '/internal/auth/dev-users' })).statusCode).toBe(401)
  const response = await app.inject({ url: '/internal/auth/dev-users', headers: await bearer('adlc-api') })
  expect(response.statusCode).toBe(401)
})

it('does not have these routes in oauth mode', async () => {
  const oauth = buildApp({ db, publicKeys: [publicKey], issuer: ISSUER })
  const headers = await bearer('adlc-api-auth')
  expect((await oauth.inject({ url: '/internal/auth/dev-users', headers })).statusCode).toBe(404)
  const post = await oauth.inject({ method: 'POST', url: '/internal/auth/dev-sign-in', headers, payload: {} })
  expect(post.statusCode).toBe(404)
  await oauth.close()
})
