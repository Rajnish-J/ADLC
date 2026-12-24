import { generateKeyPairSync } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { importJWK, SignJWT } from 'jose'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { buildApp } from '../app.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { auditLog, organizationEmailDomains, organizations, sessions, users } from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { createSession, hashSessionId, revokeUserSessions, rotateSession, useSession } from './sessions.js'

const ISSUER = 'http://localhost:3000'
const DAY = 86_400

function keyPair() {
  const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
  const publicKey = { kty: 'OKP', crv: 'Ed25519', kid: 'k', x: x! } as const
  return { publicKey, privateKey: { ...publicKey, d: d! } }
}
const web = keyPair()
const stranger = keyPair()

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
  await db.insert(organizationEmailDomains).values({ domain: 'example.com', orgId })
  app = buildApp({ db, publicKeys: [web.publicKey], issuer: ISSUER })
})
afterAll(async () => {
  await app?.close()
  await connection?.close()
  await database?.drop()
})
beforeEach(async () => {
  await db.delete(users)
})

interface TokenChanges {
  audience?: string
  issuer?: string
  type?: string
  issuedAt?: number
  lifetime?: number
  key?: typeof web.privateKey
}

async function token(claims: Record<string, unknown>, changes: TokenChanges = {}) {
  const { audience = 'adlc-api', issuer = ISSUER, type = 'adlc+jwt', lifetime = 300, key = web.privateKey } = changes
  const issuedAt = changes.issuedAt ?? Math.floor(Date.now() / 1000)
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'EdDSA', typ: type, kid: key.kid })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + lifetime)
    .sign(await importJWK({ ...key }, 'EdDSA'))
}

const internal = async (path: string, payload: object) =>
  app.inject({
    method: 'POST',
    url: path,
    headers: { authorization: `Bearer ${await token({}, { audience: 'adlc-api-auth', lifetime: 60 })}` },
    payload,
  })

async function signIn(changes: { previousSid?: string } = {}) {
  const response = await internal('/internal/auth/sign-in', {
    provider: 'google',
    providerAccountId: 'account-1',
    email: 'ada@example.com',
    emailVerified: true,
    hostedDomain: 'example.com',
    displayName: 'Ada',
    avatarUrl: null,
    ...changes,
  })
  expect(response.statusCode).toBe(200)
  const { userId, sessionId } = response.json<{ userId: string; sessionId: string }>()
  return { userId, sessionId, sid: hashSessionId(sessionId) }
}

const me = (authorization?: string) =>
  app.inject({ url: '/api/v1/me', headers: authorization ? { authorization } : {} })
const meAs = async (session: { userId: string; sid: string }, changes?: TokenChanges) =>
  me(`Bearer ${await token({ sub: session.userId, sid: session.sid }, changes)}`)

const row = async (sid: string) => (await db.select().from(sessions).where(eq(sessions.id, sid)))[0]!
/** Moves a session's times into the past. */
const age = (sid: string, values: Record<string, number>) =>
  db
    .update(sessions)
    .set(
      Object.fromEntries(
        Object.entries(values).map(([column, seconds]) => [column, sql`now() - make_interval(secs => ${seconds})`]),
      ),
    )
    .where(eq(sessions.id, sid))
const daysFromNow = (date: Date) => (date.getTime() - Date.now()) / 1000 / DAY

it('starts a session on sign-in, stores only its hash and answers /me with it', async () => {
  const session = await signIn()
  const stored = await row(session.sid)
  expect(stored).toMatchObject({ userId: session.userId, revokedAt: null })
  expect(daysFromNow(stored.expiresAt)).toBeCloseTo(7, 2)
  expect(JSON.stringify(await db.select().from(sessions))).not.toContain(session.sessionId)

  const response = await meAs(session)
  expect([response.statusCode, response.json()]).toEqual([
    200,
    {
      user: {
        id: session.userId,
        email: 'ada@example.com',
        displayName: 'Ada',
        avatarUrl: null,
        orgRole: 'member',
      },
      organization: { id: orgId, name: 'Test', slug: 'test' },
      capabilities: [],
      preferences: {},
    },
  ])
})

it('refuses a request without a bearer, and a tampered, expired or misused one', async () => {
  const session = await signIn()
  const claims = { sub: session.userId, sid: session.sid }
  const good = await token(claims)
  const [header, , signature] = good.split('.')
  const forged = Buffer.from(JSON.stringify({ ...claims, sub: orgId })).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const refused = [
    undefined,
    'Bearer nonsense',
    `Bearer ${header}.${forged}.${signature}`,
    `Bearer ${await token(claims, { issuedAt: now - 600 })}`,
    `Bearer ${await token(claims, { issuedAt: now + 120 })}`,
    `Bearer ${await token(claims, { lifetime: 3600 })}`,
    `Bearer ${await token(claims, { key: stranger.privateKey })}`,
    `Bearer ${await token(claims, { audience: 'adlc-api-auth', lifetime: 60 })}`,
    `Bearer ${await token(claims, { issuer: 'https://evil.example' })}`,
    `Bearer ${await token(claims, { type: 'JWT' })}`,
    `Bearer ${await token({ sub: session.userId })}`,
    `Bearer ${await token({ sub: orgId, sid: session.sid })}`,
    `Bearer ${await token({ sub: session.userId, sid: hashSessionId('unknown') })}`,
    `Bearer ${await token({ sub: 'not-a-uuid', sid: session.sid })}`,
  ]
  for (const authorization of refused) {
    const response = await me(authorization)
    expect([authorization, response.statusCode]).toEqual([authorization, 401])
  }
  expect((await me(`Bearer ${good}`)).statusCode).toBe(200)
})

it('never accepts a bearer on the internal routes', async () => {
  const session = await signIn()
  const response = await app.inject({
    method: 'POST',
    url: '/internal/auth/sign-out',
    headers: { authorization: `Bearer ${await token({ sub: session.userId, sid: session.sid })}` },
    payload: { sid: session.sid },
  })
  expect(response.statusCode).toBe(401)
  expect((await row(session.sid)).revokedAt).toBeNull()
})

it('ends the session on sign-out, for good', async () => {
  const session = await signIn()
  expect((await internal('/internal/auth/sign-out', { sid: session.sid })).statusCode).toBe(204)
  expect((await meAs(session)).statusCode).toBe(401)
  const { revokedAt } = await row(session.sid)
  expect((await internal('/internal/auth/sign-out', { sid: session.sid })).statusCode).toBe(204)
  expect((await row(session.sid)).revokedAt).toEqual(revokedAt)
  expect((await internal('/internal/auth/sign-out', { sid: 'x' })).statusCode).toBe(400)
})

const audit = (userId: string) => db.select().from(auditLog).where(eq(auditLog.actorId, userId)).orderBy(auditLog.id)

it('records every sign-in and the first sign-out, without the email or the session', async () => {
  const session = await signIn()
  await signIn({ previousSid: session.sid })
  // The new sign-in ended the first session, so there is nothing left to sign out of.
  await internal('/internal/auth/sign-out', { sid: session.sid })
  const last = await signIn()
  await internal('/internal/auth/sign-out', { sid: last.sid })
  await internal('/internal/auth/sign-out', { sid: last.sid })
  await internal('/internal/auth/sign-out', { sid: hashSessionId('unknown') })

  const entries = await audit(session.userId)
  const target = { orgId, projectId: null, targetType: 'user', targetId: session.userId, before: null, client: 'web' }
  const signedIn = { ...target, action: 'user.signed_in' }
  expect(entries).toMatchObject([
    { ...target, action: 'user.created' },
    { ...signedIn, after: { provider: 'google', outcome: 'created', authMethod: 'session' } },
    { ...signedIn, after: { provider: 'google', outcome: 'returning', authMethod: 'session' } },
    { ...signedIn, after: { provider: 'google', outcome: 'returning', authMethod: 'session' } },
    { ...target, action: 'user.signed_out', after: { authMethod: 'session' } },
  ])
  const text = JSON.stringify(entries)
  for (const secret of ['ada@example.com', session.sessionId, session.sid, last.sessionId, last.sid]) {
    expect(text).not.toContain(secret)
  }
})

it('revokes the previous session of the browser on a new sign-in', async () => {
  const first = await signIn()
  const other = await signIn()
  const second = await signIn({ previousSid: first.sid })
  expect(second.sessionId).not.toBe(first.sessionId)
  expect((await meAs(first)).statusCode).toBe(401)
  expect((await meAs(other)).statusCode).toBe(200)
  expect((await meAs(second)).statusCode).toBe(200)
})

it('refuses an expired session and a deleted user', async () => {
  const session = await signIn()
  await age(session.sid, { expiresAt: 1 })
  expect((await meAs(session)).statusCode).toBe(401)
  expect(await useSession(db, session.sid, session.userId)).toBeNull()

  const next = await signIn()
  await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, next.userId))
  expect((await meAs(next)).statusCode).toBe(401)
})

it('slides the expiry on use, at most once a minute and never past 30 days', async () => {
  const session = await signIn()
  const before = await row(session.sid)
  await meAs(session)
  expect(await row(session.sid)).toEqual(before)

  await age(session.sid, { lastSeenAt: 3600 })
  await db.update(sessions).set({ expiresAt: sql`now() + interval '1 day'` })
  await meAs(session)
  expect(daysFromNow((await row(session.sid)).expiresAt)).toBeCloseTo(7, 2)

  await age(session.sid, { createdAt: 28 * DAY, lastSeenAt: 3600 })
  await meAs(session)
  expect(daysFromNow((await row(session.sid)).expiresAt)).toBeCloseTo(2, 2)
})

it('rotates a live session without extending its absolute limit', async () => {
  const session = await signIn()
  await age(session.sid, { createdAt: 28 * DAY })
  const sessionId = (await rotateSession(db, session.sid))!
  const rotated = { userId: session.userId, sid: hashSessionId(sessionId) }
  expect((await meAs(session)).statusCode).toBe(401)
  expect((await meAs(rotated)).statusCode).toBe(200)
  expect(daysFromNow((await row(rotated.sid)).expiresAt)).toBeCloseTo(2, 2)
  // A revoked session is never revived.
  expect(await rotateSession(db, session.sid)).toBeNull()
})

it('revokes every session of one user', async () => {
  const session = await signIn()
  const [other] = await db.insert(users).values({ orgId, email: 'bo@example.com', displayName: 'Bo' }).returning()
  const theirs = { userId: other!.id, sid: hashSessionId(await createSession(db, other!.id)) }
  await revokeUserSessions(db, session.userId)
  expect((await meAs(session)).statusCode).toBe(401)
  expect((await meAs(theirs)).statusCode).toBe(200)
})
