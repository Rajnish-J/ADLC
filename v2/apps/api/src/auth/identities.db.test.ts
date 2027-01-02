// Linking and unlinking sign-in accounts through the internal routes, with a stand-in for GitHub.
import { generateKeyPairSync } from 'node:crypto'
import type { OAuthProvider, SignInRequest } from '@adlc/contracts'
import { and, eq, sql } from 'drizzle-orm'
import { importJWK, SignJWT } from 'jose'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../app.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import {
  auditLog,
  githubUserTokens,
  notifications,
  oauthIdentities,
  organizationEmailDomains,
  organizations,
  sessions,
  users,
} from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { EventBus, type BusItem } from '../events/bus.js'
import { CredentialCipher } from '../repos/cipher.js'
import { GitHubClient } from '../repos/github.js'
import { RepoSyncRunner } from '../repos/jobs.js'
import { createSession, hashSessionId } from './sessions.js'

const ISSUER = 'http://localhost:3000'
const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
const key = { kty: 'OKP', crv: 'Ed25519', kid: 'k', x: x! } as const

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let db: ReturnType<typeof openDb>['db']
let app: ReturnType<typeof buildApp>
let orgId: string

/** The account that GitHub says the code is for. */
let account: { id: number; email: string }
let redirects: (string | null)[]
/** Who was told that their accounts changed. */
let told: BusItem[] = []
const fakeGitHub: typeof fetch = async (input, init) => {
  const url = String(input)
  if (url === 'https://github.com/login/oauth/access_token') {
    redirects.push((init!.body as URLSearchParams).get('redirect_uri'))
    return Response.json({
      access_token: 'ghu_access',
      expires_in: 28_800,
      refresh_token: 'ghr_refresh',
      refresh_token_expires_in: 15_000_000,
    })
  }
  if (url.startsWith('https://api.github.com/user/emails')) {
    return Response.json([{ email: account.email, primary: true, verified: true }])
  }
  return Response.json({ id: account.id, login: 'ada' })
}

beforeAll(async () => {
  database = await createTestDatabase()
  connection = openDb(database.url)
  db = connection.db
  await runMigrations(db)
  const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
  orgId = org!.id
  await db.insert(organizationEmailDomains).values({ domain: 'example.com', orgId })
  const bus = new EventBus()
  bus.subscribe((item) => told.push(item))
  const deps = {
    db,
    bus,
    github: new GitHubClient({ fetch: fakeGitHub }),
    cipher: new CredentialCipher(Buffer.alloc(32, 1).toString('base64')),
    userAuth: { client: { clientId: 'id', clientSecret: 'secret' }, redirectUri: `${ISSUER}/cb` },
  }
  app = buildApp({ db, publicKeys: [key], issuer: ISSUER }, { bus, repoSync: new RepoSyncRunner(deps) })
})
afterAll(async () => {
  await app?.close()
  await connection?.close()
  await database?.drop()
})
beforeEach(async () => {
  await db.delete(users)
  account = { id: 583231, email: 'ada@private.test' }
  redirects = []
  told = []
})

async function internal(path: string, payload: object) {
  const token = await new SignJWT()
    .setProtectedHeader({ alg: 'EdDSA', typ: 'adlc+jwt', kid: 'k' })
    .setIssuer(ISSUER)
    .setAudience('adlc-api-auth')
    .setIssuedAt()
    .setExpirationTime('60s')
    .sign(await importJWK({ ...key, d: d! }, 'EdDSA'))
  return app.inject({
    method: 'POST',
    url: `/internal/auth/${path}`,
    headers: { authorization: `Bearer ${token}` },
    payload,
  })
}

/** Somebody who signs in with `providers`, and a session of theirs. */
async function person(email: string, ...providers: OAuthProvider[]) {
  const [user] = await db.insert(users).values({ orgId, email, displayName: 'Ada' }).returning()
  for (const provider of providers) {
    await db
      .insert(oauthIdentities)
      .values({ provider, providerAccountId: `${provider}-${user!.id}`, email, userId: user!.id })
  }
  const sid = hashSessionId(await createSession(db, user!.id))
  return { userId: user!.id, sid }
}
type Person = Awaited<ReturnType<typeof person>>

const gitHubCode = { provider: 'github', code: 'the-code', codeVerifier: 'v'.repeat(43) }
const google = (changes: Partial<SignInRequest> = {}): SignInRequest => ({
  provider: 'google',
  providerAccountId: 'google-1',
  email: 'ada@gmail.com',
  emailVerified: true,
  hostedDomain: null,
  displayName: 'Ada',
  avatarUrl: null,
  ...changes,
})
const link = (who: Person, proof: object = gitHubCode) => internal('link', { ...who, proof })
const unlink = (who: Person, provider: OAuthProvider) => internal('unlink', { ...who, provider })

const providersOf = async (userId: string) =>
  (await db.select().from(oauthIdentities).where(eq(oauthIdentities.userId, userId)))
    .map(({ provider }) => provider)
    .sort()
const isLive = async (sid: string) =>
  (await db.select().from(sessions).where(eq(sessions.id, sid)))[0]!.revokedAt === null
const auditOf = async (userId: string) =>
  (await db.select().from(auditLog).where(eq(auditLog.targetId, userId)).orderBy(auditLog.id)).map(
    ({ action, after }) => ({ action, after }),
  )
const makeOld = (sid: string) =>
  db
    .update(sessions)
    .set({ createdAt: sql`now() - interval '11 minutes'` })
    .where(eq(sessions.id, sid))

async function expectRefused(response: Awaited<ReturnType<typeof link>>, status: number, error: string, who: Person) {
  expect([response.statusCode, response.json()]).toEqual([status, { error, message: expect.any(String) }])
  expect(await auditOf(who.userId)).toEqual([])
  expect(told.filter(({ userId }) => userId === who.userId)).toEqual([])
}

describe('linking', () => {
  it('links GitHub to an account made with Google, whatever its address, and connects it', async () => {
    const ada = await person('ada@example.com', 'google')
    const response = await link(ada)
    expect([response.statusCode, response.json()]).toEqual([
      200,
      { outcome: 'linked', sessionId: expect.any(String), connectProblem: null },
    ])
    expect(response.body).not.toMatch(/gh[ur]_/)
    expect(redirects).toEqual([`${ISSUER}/api/auth/github/connect/callback`])
    expect(await providersOf(ada.userId)).toEqual(['github', 'google'])
    expect(await db.select().from(githubUserTokens)).toMatchObject([{ userId: ada.userId, githubAccountId: '583231' }])
    expect(await auditOf(ada.userId)).toMatchObject([
      { action: 'identity.linked', after: { provider: 'github', automatic: false } },
      { action: 'github.authorized', after: { via: 'link' } },
    ])
    expect(await db.select().from(notifications)).toMatchObject([
      { userId: ada.userId, kind: 'identity.linked', data: { provider: 'github' } },
    ])
    expect(told.length).toBeGreaterThan(0)
    for (const item of told) expect(item).toEqual({ userId: ada.userId, event: { type: 'account.changed' } })
    // The session goes on under another id.
    const sid = hashSessionId(response.json<{ sessionId: string }>().sessionId)
    expect([await isLive(ada.sid), await isLive(sid)]).toEqual([false, true])

    const signedIn = await internal('sign-in', gitHubCode)
    expect(signedIn.json()).toMatchObject({ userId: ada.userId, outcome: 'returning' })
  })

  it('links Google to an account made with GitHub', async () => {
    const ada = await person('ada@example.com', 'github')
    expect((await link(ada, google())).json()).toMatchObject({ outcome: 'linked', connectProblem: null })
    expect(told).toEqual([{ userId: ada.userId, event: { type: 'account.changed' } }])
    expect((await internal('sign-in', google())).json()).toMatchObject({ userId: ada.userId, outcome: 'returning' })
  })

  it('connects an account again that is linked already, also long after the sign-in', async () => {
    const ada = await person('ada@example.com', 'google')
    const { sessionId } = (await link(ada)).json<{ sessionId: string }>()
    await db.delete(githubUserTokens)
    const later = { ...ada, sid: hashSessionId(sessionId) }
    await makeOld(later.sid)
    expect((await link(later)).json()).toEqual({ outcome: 'known', sessionId: null, connectProblem: null })
    expect(await db.select().from(githubUserTokens)).toHaveLength(1)
    expect(await isLive(later.sid)).toBe(true)
  })

  it('refuses an account of somebody else, which stays theirs', async () => {
    const ada = await person('ada@example.com', 'google')
    const other = await person('other@example.com', 'google')
    await link(other)
    await expectRefused(await link(ada), 409, 'account_in_use', ada)
    expect(await providersOf(ada.userId)).toEqual(['google'])
    expect(await providersOf(other.userId)).toEqual(['github', 'google'])
  })

  it('refuses an address that somebody else has', async () => {
    const ada = await person('ada@example.com', 'google')
    await person('other@example.com', 'google')
    account.email = 'Other@example.com'
    await expectRefused(await link(ada), 409, 'email_in_use', ada)
  })

  it('refuses a second account of one provider', async () => {
    const ada = await person('ada@example.com', 'google')
    await expectRefused(await link(ada, google()), 409, 'other_account_linked', ada)
  })

  it('refuses an address that is not verified', async () => {
    const ada = await person('ada@example.com', 'github')
    await expectRefused(await link(ada, google({ emailVerified: false })), 403, 'email_unverified', ada)
  })

  it('needs a sign-in from the last minutes, and the live session of this person', async () => {
    const ada = await person('ada@example.com', 'google')
    const other = await person('other@example.com', 'google')
    await expectRefused(await link({ ...ada, sid: other.sid }), 401, 'session_ended', ada)
    await makeOld(ada.sid)
    await expectRefused(await link(ada), 403, 'recent_sign_in_required', ada)
    await db
      .update(sessions)
      .set({ revokedAt: sql`now()`, createdAt: sql`now()` })
      .where(eq(sessions.id, ada.sid))
    await expectRefused(await link(ada), 401, 'session_ended', ada)
    expect(await providersOf(ada.userId)).toEqual(['google'])
  })

  it('gives one account to one of two people who link it at once', async () => {
    const people = [await person('ada@example.com', 'google'), await person('bob@example.com', 'google')]
    const answers = await Promise.all(people.map((who) => link(who)))
    expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual([200, 409])
    expect(await db.select().from(oauthIdentities).where(eq(oauthIdentities.provider, 'github'))).toHaveLength(1)
  })

  it('does nothing twice when one person links twice at once', async () => {
    const ada = await person('ada@example.com', 'google')
    await Promise.all([link(ada), link(ada)])
    expect(await providersOf(ada.userId)).toEqual(['github', 'google'])
    const linked = (await auditOf(ada.userId)).filter(({ action }) => action === 'identity.linked')
    expect(linked).toHaveLength(1)
  })

  it('refuses another account than that of the token the person saved, and keeps a token of the same', async () => {
    const ada = await person('ada@example.com', 'google')
    const token = (githubAccountId: string) => ({
      userId: ada.userId,
      githubAccountId,
      kind: 'pat' as const,
      login: 'ada',
      tokenEnc: 'v2:x',
      tokenHint: 'WXYZ',
    })
    await db.insert(githubUserTokens).values(token('1'))
    await expectRefused(await link(ada), 409, 'github_token_of_another_account', ada)
    await db.update(githubUserTokens).set(token('583231'))
    expect((await link(ada)).json()).toMatchObject({ outcome: 'linked', connectProblem: null })
    expect(await db.select().from(githubUserTokens)).toMatchObject([token('583231')])
  })

  it('links without connecting when somebody else connected that GitHub account for commits', async () => {
    const ada = await person('ada@example.com', 'google')
    const other = await person('other@example.com', 'google')
    await db.insert(githubUserTokens).values({
      userId: other.userId,
      githubAccountId: '583231',
      refreshTokenEnc: 'v2:x',
      refreshExpiresAt: new Date(Date.now() + 1000),
    })
    expect((await link(ada)).json()).toMatchObject({ outcome: 'linked', connectProblem: 'github_account_in_use' })
  })
})

describe('unlinking', () => {
  it('removes GitHub with its connection, and renews the session', async () => {
    const ada = await person('ada@example.com', 'google')
    const { sessionId } = (await link(ada)).json<{ sessionId: string }>()
    const now = { ...ada, sid: hashSessionId(sessionId) }
    const response = await unlink(now, 'github')
    expect([response.statusCode, response.json()]).toEqual([200, { sessionId: expect.any(String) }])
    expect(await providersOf(ada.userId)).toEqual(['google'])
    expect(await db.select().from(githubUserTokens)).toEqual([])
    expect(await isLive(now.sid)).toBe(false)
    expect((await auditOf(ada.userId)).slice(2)).toMatchObject([
      { action: 'identity.unlinked', after: { provider: 'github' } },
      { action: 'github.authorization_removed' },
    ])
    expect(
      await db
        .select()
        .from(notifications)
        .where(and(eq(notifications.userId, ada.userId), eq(notifications.kind, 'identity.unlinked'))),
    ).toHaveLength(1)
  })

  it('keeps a token that the person saved for their commits', async () => {
    const ada = await person('ada@example.com', 'google', 'github')
    await db.insert(githubUserTokens).values({
      userId: ada.userId,
      githubAccountId: '583231',
      kind: 'pat',
      login: 'ada',
      tokenEnc: 'v2:x',
      tokenHint: 'WXYZ',
    })
    expect((await unlink(ada, 'github')).statusCode).toBe(200)
    expect(await db.select().from(githubUserTokens)).toHaveLength(1)
  })

  it('never removes the last account, and not one that is not there', async () => {
    const ada = await person('ada@example.com', 'google')
    await expectRefused(await unlink(ada, 'google'), 409, 'last_account', ada)
    await expectRefused(await unlink(ada, 'github'), 404, 'not_linked', ada)
  })

  it('keeps one of two accounts that are removed at once', async () => {
    const ada = await person('ada@example.com', 'google', 'github')
    const second = { ...ada, sid: hashSessionId(await createSession(db, ada.userId)) }
    const answers = await Promise.all([unlink(ada, 'google'), unlink(second, 'github')])
    expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual([200, 409])
    expect(await providersOf(ada.userId)).toHaveLength(1)
  })

  it('needs a sign-in from the last minutes', async () => {
    const ada = await person('ada@example.com', 'google', 'github')
    await makeOld(ada.sid)
    await expectRefused(await unlink(ada, 'google'), 403, 'recent_sign_in_required', ada)
  })
})

it('shows a person their own accounts', async () => {
  const ada = await person('ada@example.com', 'google')
  await person('other@example.com', 'github')
  const token = await new SignJWT({ sub: ada.userId, sid: ada.sid })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'adlc+jwt', kid: 'k' })
    .setIssuer(ISSUER)
    .setAudience('adlc-api')
    .setIssuedAt()
    .setExpirationTime('300s')
    .sign(await importJWK({ ...key, d: d! }, 'EdDSA'))
  const response = await app.inject({ url: '/api/v1/me/identities', headers: { authorization: `Bearer ${token}` } })
  expect(response.json()).toEqual({
    identities: [{ provider: 'google', email: 'ada@example.com', linkedAt: expect.any(String) }],
  })
})
