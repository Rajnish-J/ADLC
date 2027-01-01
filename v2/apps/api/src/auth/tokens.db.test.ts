import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { importJWK, SignJWT } from 'jose'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { buildApp } from '../app.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { auditLog, computerSignInCodes, organizations, personalAccessTokens, sessions, users } from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { requireUser } from './bearer.js'
import { createSession, hashSessionId, rotateSession } from './sessions.js'

const ISSUER = 'http://localhost:3000'

const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
const publicKey = { kty: 'OKP', crv: 'Ed25519', kid: 'k', x: x! } as const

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
  const auth = { db, publicKeys: [publicKey], issuer: ISSUER }
  app = buildApp(auth)
  // Shows what a route learns about its caller.
  app.get('/test/caller', { onRequest: requireUser(auth) }, async (request) => ({ authMethod: request.authMethod }))
})
afterAll(async () => {
  await app?.close()
  await connection?.close()
  await database?.drop()
})
beforeEach(async () => {
  await db.delete(users)
})

async function sign(claims: Record<string, unknown>, audience: string, seconds: number) {
  const now = Math.floor(Date.now() / 1000)
  const jwt = await new SignJWT(claims)
    .setProtectedHeader({ alg: 'EdDSA', typ: 'adlc+jwt', kid: 'k' })
    .setIssuer(ISSUER)
    .setAudience(audience)
    .setIssuedAt(now)
    .setExpirationTime(now + seconds)
    .sign(await importJWK({ ...publicKey, d: d! }, 'EdDSA'))
  return `Bearer ${jwt}`
}

async function person(name = 'ada') {
  const [user] = await db
    .insert(users)
    .values({ orgId, email: `${name}@example.com`, displayName: name })
    .returning()
  const userId = user!.id
  const sessionId = await createSession(db, userId)
  const sid = hashSessionId(sessionId)
  return { userId, sid, session: await sign({ sub: userId, sid }, 'adlc-api', 300) }
}

type Method = 'GET' | 'POST' | 'DELETE'
const call = (method: Method, url: string, authorization: string, payload?: object) =>
  app.inject({ method, url, headers: { authorization }, ...(payload ? { payload } : {}) })

async function newToken(session: string, payload: object = { name: 'Laptop' }) {
  const response = await call('POST', '/api/v1/tokens', session, payload)
  expect(response.statusCode).toBe(201)
  const { token, accessToken } = response.json<{ token: string; accessToken: { id: string; expiresAt: string } }>()
  return { ...accessToken, token, bearer: `Bearer ${token}` }
}

const stored = async (id: string) =>
  (await db.select().from(personalAccessTokens).where(eq(personalAccessTokens.id, id)))[0]!
const change = (id: string, values: Record<string, unknown>) =>
  db.update(personalAccessTokens).set(values).where(eq(personalAccessTokens.id, id))
const listed = async (session: string) =>
  (await call('GET', '/api/v1/tokens', session)).json<{ tokens: { id: string }[] }>().tokens.map((token) => token.id)
/** Audit entries are never deleted, so each test reads only its own user's. */
const audit = (userId: string) => db.select().from(auditLog).where(eq(auditLog.actorId, userId)).orderBy(auditLog.id)

it('creates a prefixed token that is shown once and stored only as a hash', async () => {
  const ada = await person()
  const created = await newToken(ada.session)
  expect(created.token).toMatch(/^sdlc_pat_[\w-]{43}$/)

  const row = await stored(created.id)
  expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/)
  expect(row.hint).toBe(created.token.slice(0, 13))
  expect(JSON.stringify(row)).not.toContain(created.token)
  expect(row.lastUsedAt).toBeNull()

  const list = await call('GET', '/api/v1/tokens', ada.session)
  expect(list.body).not.toContain(created.token)
  expect(list.body).not.toContain(row.tokenHash)
})

it.each([
  [undefined, 90],
  [30, 30],
  [365, 365],
])('records when a token of %s days expires', async (expiresInDays, days) => {
  const ada = await person()
  const created = await newToken(ada.session, { name: 'Laptop', expiresInDays })
  const row = await stored(created.id)
  expect(Math.round((row.expiresAt!.getTime() - row.createdAt.getTime()) / 86_400_000)).toBe(days)
})

it('refuses a token without a name or with a lifetime that is not offered', async () => {
  const ada = await person()
  for (const payload of [{}, { name: ' ' }, { name: 'x', expiresInDays: null }, { name: 'x', expiresInDays: 1 }]) {
    expect((await call('POST', '/api/v1/tokens', ada.session, payload)).statusCode).toBe(400)
  }
  const notJson = await app.inject({
    method: 'POST',
    url: '/api/v1/tokens',
    headers: { authorization: ada.session, 'content-type': 'application/json' },
    payload: '{',
  })
  expect(notJson.statusCode).toBe(400)
})

it('needs a sign-in from the last 10 minutes to create, which rotation does not renew', async () => {
  const ada = await person()
  const created = await newToken(ada.session)
  await db
    .update(sessions)
    .set({ createdAt: sql`now() - interval '11 minutes'` })
    .where(eq(sessions.id, ada.sid))

  const late = await call('POST', '/api/v1/tokens', ada.session, { name: 'Another' })
  expect([late.statusCode, late.json().error]).toEqual([403, 'recent_sign_in_required'])

  const sid = hashSessionId((await rotateSession(db, ada.sid))!)
  const rotated = await sign({ sub: ada.userId, sid }, 'adlc-api', 300)
  expect((await call('POST', '/api/v1/tokens', rotated, { name: 'Another' })).statusCode).toBe(403)

  // Listing and revoking do not ask for it.
  expect(await listed(rotated)).toEqual([created.id])
  expect((await call('DELETE', `/api/v1/tokens/${created.id}`, rotated)).statusCode).toBe(204)
})

it('signs in on the API, records authMethod = token and when the token was last used', async () => {
  const ada = await person()
  const { id, bearer } = await newToken(ada.session)

  const me = await call('GET', '/api/v1/me', bearer)
  expect(me.statusCode).toBe(200)
  expect(me.json().user.id).toBe(ada.userId)
  expect((await call('GET', '/test/caller', bearer)).json()).toEqual({ authMethod: 'token' })
  expect((await call('GET', '/test/caller', ada.session)).json()).toEqual({ authMethod: 'session' })
  const first = (await stored(id)).lastUsedAt!
  expect(first).not.toBeNull()

  // Written at most once a minute.
  await call('GET', '/api/v1/me', bearer)
  expect((await stored(id)).lastUsedAt).toEqual(first)
  await change(id, { lastUsedAt: sql`now() - interval '2 minutes'` })
  await call('GET', '/api/v1/me', bearer)
  expect((await stored(id)).lastUsedAt!.getTime()).toBeGreaterThanOrEqual(first.getTime())
})

it('refuses a token that is unknown, expired, revoked or whose user is deleted', async () => {
  const ada = await person()
  const expired = await newToken(ada.session)
  const revoked = await newToken(ada.session)
  const orphaned = await newToken(ada.session)
  await change(expired.id, { expiresAt: sql`now() - interval '1 second'` })
  expect((await call('DELETE', `/api/v1/tokens/${revoked.id}`, ada.session)).statusCode).toBe(204)

  const status = async (bearer: string) => (await call('GET', '/api/v1/me', bearer)).statusCode
  expect(await status(expired.bearer)).toBe(401)
  expect(await status(revoked.bearer)).toBe(401)
  expect(await status(`Bearer sdlc_pat_${'a'.repeat(43)}`)).toBe(401)
  expect((await stored(expired.id)).lastUsedAt).toBeNull()
  // An expired token stays listed, a revoked one does not.
  expect((await listed(ada.session)).sort()).toEqual([expired.id, orphaned.id].sort())

  expect(await status(orphaned.bearer)).toBe(200)
  await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, ada.userId))
  expect(await status(orphaned.bearer)).toBe(401)
})

it('does not let a token list, create or revoke other tokens, or use the internal routes', async () => {
  const ada = await person()
  const token = await newToken(ada.session)
  const other = await newToken(ada.session)

  for (const response of [
    await call('GET', '/api/v1/tokens', token.bearer),
    await call('POST', '/api/v1/tokens', token.bearer, { name: 'More' }),
    await call('DELETE', `/api/v1/tokens/${other.id}`, token.bearer),
    await call('DELETE', `/api/v1/tokens/${randomUUID()}`, token.bearer),
  ]) {
    expect([response.statusCode, response.json().error]).toEqual([403, 'session_required'])
  }
  const internal = await call('POST', '/internal/auth/sign-out-everywhere', token.bearer, {
    sid: ada.sid,
    revokeTokens: true,
  })
  expect(internal.statusCode).toBe(401)
  expect(await listed(ada.session)).toHaveLength(2)
})

it.each(['current', 'its id'])('lets a token revoke itself by %s', async (by) => {
  const ada = await person()
  const token = await newToken(ada.session)
  const response = await call('DELETE', `/api/v1/tokens/${by === 'current' ? 'current' : token.id}`, token.bearer)
  expect(response.statusCode).toBe(204)
  expect((await call('GET', '/api/v1/me', token.bearer)).statusCode).toBe(401)
  expect((await audit(ada.userId)).at(-1)).toMatchObject({
    action: 'token.revoked',
    targetId: token.id,
    client: 'api',
    after: { authMethod: 'token' },
  })
})

it('has no current token for a session', async () => {
  const ada = await person()
  expect((await call('DELETE', '/api/v1/tokens/current', ada.session)).statusCode).toBe(400)
})

it('keeps each person to their own tokens', async () => {
  const ada = await person()
  const bob = await person('bob')
  const token = await newToken(ada.session)

  expect(await listed(bob.session)).toEqual([])
  for (const id of [token.id, randomUUID(), 'nonsense']) {
    expect((await call('DELETE', `/api/v1/tokens/${id}`, bob.session)).statusCode).toBe(404)
  }
  expect((await call('GET', '/api/v1/me', token.bearer)).statusCode).toBe(200)
})

it('audits creation and revocation without the token or its hash', async () => {
  const ada = await person()
  const { id, token } = await newToken(ada.session)
  const { tokenHash } = await stored(id)
  await call('DELETE', `/api/v1/tokens/${id}`, ada.session)
  // Revoking again changes and records nothing.
  expect((await call('DELETE', `/api/v1/tokens/${id}`, ada.session)).statusCode).toBe(404)

  const entries = await audit(ada.userId)
  const target = { orgId, targetType: 'personal_access_token', targetId: id, client: 'web' }
  expect(entries).toMatchObject([
    { ...target, action: 'token.created', after: { name: 'Laptop', authMethod: 'session' } },
    { ...target, action: 'token.revoked', after: { name: 'Laptop', authMethod: 'session' } },
  ])
  const text = JSON.stringify(entries)
  expect(text).not.toContain(token)
  expect(text).not.toContain(tokenHash)
})

const signOutEverywhere = async (sid: string, revokeTokens: boolean) =>
  call('POST', '/internal/auth/sign-out-everywhere', await sign({}, 'adlc-api-auth', 60), { sid, revokeTokens })

it.each([true, false])('signs out every session, revoking tokens: %s', async (revokeTokens) => {
  const ada = await person()
  const bob = await person('bob')
  const laptop = await sign(
    { sub: ada.userId, sid: hashSessionId(await createSession(db, ada.userId)) },
    'adlc-api',
    300,
  )
  const token = await newToken(ada.session)
  const bobs = await newToken(bob.session)

  expect((await signOutEverywhere(ada.sid, revokeTokens)).statusCode).toBe(204)

  const status = async (authorization: string) => (await call('GET', '/api/v1/me', authorization)).statusCode
  expect(await status(ada.session)).toBe(401)
  expect(await status(laptop)).toBe(401)
  expect(await status(token.bearer)).toBe(revokeTokens ? 401 : 200)
  expect(await status(bob.session)).toBe(200)
  expect(await status(bobs.bearer)).toBe(200)
  expect((await audit(ada.userId)).at(-1)).toMatchObject({
    action: 'user.signed_out_everywhere',
    after: { tokensRevoked: revokeTokens ? 1 : 0 },
  })
})

it('forgets a yes to a computer that no window used yet, with the tokens', async () => {
  const ada = await person()
  const challenge = 'c'.repeat(43)
  const allow = () => call('POST', '/api/v1/tokens/computers', ada.session, { name: 'PC', challenge })
  expect((await allow()).statusCode).toBe(201)
  expect((await signOutEverywhere(ada.sid, true)).statusCode).toBe(204)
  const codes = await db.select().from(computerSignInCodes).where(eq(computerSignInCodes.userId, ada.userId))
  expect(codes).toEqual([])
})

it('changes nothing for a session that is no longer live', async () => {
  const ada = await person()
  const token = await newToken(ada.session)
  await db
    .update(sessions)
    .set({ revokedAt: sql`now()` })
    .where(eq(sessions.id, ada.sid))

  expect((await signOutEverywhere(ada.sid, true)).statusCode).toBe(401)
  expect((await call('GET', '/api/v1/me', token.bearer)).statusCode).toBe(200)
})
