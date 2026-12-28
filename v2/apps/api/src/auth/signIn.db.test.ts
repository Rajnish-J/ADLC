import { generateKeyPairSync } from 'node:crypto'
import type { SignInRequest } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { importJWK, SignJWT } from 'jose'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { buildApp } from '../app.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import {
  auditLog,
  invitations,
  notifications,
  oauthIdentities,
  organizationEmailDomains,
  organizations,
  users,
} from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { signIn } from './signIn.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let db: ReturnType<typeof openDb>['db']
let orgId: string

beforeAll(async () => {
  database = await createTestDatabase()
  connection = openDb(database.url)
  db = connection.db
  await runMigrations(db)
  const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
  orgId = org!.id
  await db.insert(organizationEmailDomains).values({ domain: 'example.com', orgId })
})
afterAll(async () => {
  await connection?.close()
  await database?.drop()
})
beforeEach(async () => {
  await db.delete(invitations)
  await db.delete(users)
})

let nextAccount = 1
const google = (changes: Partial<SignInRequest> = {}): SignInRequest => ({
  provider: 'google',
  providerAccountId: `account-${nextAccount++}`,
  email: 'ada@example.com',
  emailVerified: true,
  hostedDomain: 'example.com',
  displayName: 'Ada',
  avatarUrl: null,
  ...changes,
})

const HOUR = 3_600_000
const invite = (email: string, changes: Partial<typeof invitations.$inferInsert> = {}) =>
  db.insert(invitations).values({ orgId, email, expiresAt: new Date(Date.now() + HOUR), ...changes })

/** A user who signed up with GitHub, which reports `reported`. */
async function githubUser(email: string, reported = email) {
  const [user] = await db.insert(users).values({ orgId, email, displayName: 'Ada' }).returning()
  await db
    .insert(oauthIdentities)
    .values({ provider: 'github', providerAccountId: `gh-${user!.id}`, email: reported, userId: user!.id })
  return user!
}
const identitiesOf = (userId: string) => db.select().from(oauthIdentities).where(eq(oauthIdentities.userId, userId))
const auditOf = (userId: string) => db.select().from(auditLog).where(eq(auditLog.targetId, userId))
const refused = (code: string) => ({ name: 'SignInRefused', code })

it('creates a member for an allowed domain, and knows them the next time', async () => {
  const claims = google({ email: 'Ada@Example.com' })
  const first = await signIn(db, claims)
  expect(first.outcome).toBe('created')
  expect(await db.select().from(users)).toMatchObject([
    { id: first.userId, orgId, email: 'ada@example.com', displayName: 'Ada', orgRole: 'member', deletedAt: null },
  ])
  expect(await signIn(db, claims)).toEqual({ userId: first.userId, outcome: 'returning' })
  const audit = await auditOf(first.userId)
  expect(audit).toMatchObject([
    {
      action: 'user.created',
      actorId: first.userId,
      client: 'web',
      after: { provider: 'google', orgRole: 'member', via: 'domain' },
    },
  ])
})

it('names a user without a display name after their address', async () => {
  await signIn(db, google({ displayName: null }))
  expect(await db.select().from(users)).toMatchObject([{ displayName: 'ada' }])
})

it.each(['ada@sub.example.com', 'ada@notexample.com', 'ada@example.com.evil.test', 'ada@gmail.com'])(
  'refuses %s without an invitation',
  async (email) => {
    await expect(signIn(db, google({ email }))).rejects.toMatchObject(refused('signup_not_allowed'))
    expect(await db.select().from(users)).toEqual([])
  },
)

it('uses an invitation once, with its role', async () => {
  await invite('grace@other.test', { orgRole: 'org_admin' })
  const { userId, outcome } = await signIn(db, google({ email: 'Grace@Other.test', hostedDomain: null }))
  expect(outcome).toBe('created')
  expect(await db.select().from(users)).toMatchObject([{ id: userId, orgRole: 'org_admin' }])
  expect((await db.select().from(invitations))[0]!.acceptedAt).not.toBeNull()
})

it('refuses an expired and a used invitation', async () => {
  await invite('grace@other.test', { expiresAt: new Date(Date.now() - 1000) })
  await invite('used@other.test', { acceptedAt: new Date() })
  for (const email of ['grace@other.test', 'used@other.test']) {
    await expect(signIn(db, google({ email }))).rejects.toMatchObject(refused('signup_not_allowed'))
  }
})

it('allows one open invitation per address', async () => {
  await invite('grace@other.test')
  await expect(invite('grace@other.test')).rejects.toMatchObject({ cause: { code: '23505' } })
})

it('refuses an unverified and a GitHub no-reply address', async () => {
  await invite('1+ada@users.noreply.github.com')
  for (const changes of [{ emailVerified: false }, { email: '1+ada@users.noreply.github.com' }]) {
    await expect(signIn(db, google(changes))).rejects.toMatchObject(refused('email_unverified'))
  }
})

it('follows a changed provider email without changing the user', async () => {
  const claims = google()
  const { userId } = await signIn(db, claims)
  // The new address belongs to someone else, and the identity still stays where it is.
  await githubUser('other@example.com')
  expect(await signIn(db, { ...claims, email: 'other@example.com' })).toEqual({ userId, outcome: 'returning' })
  expect(await identitiesOf(userId)).toMatchObject([{ email: 'other@example.com' }])
  expect(await db.select().from(users).where(eq(users.id, userId))).toMatchObject([{ email: 'ada@example.com' }])
})

it.each([
  ['a Workspace account of the domain', 'ada@example.com', 'Example.com'],
  ['a Gmail account', 'ada@gmail.com', null],
])('links %s to the user with that address', async (_name, email, hostedDomain) => {
  const user = await githubUser(email)
  expect(await signIn(db, google({ email, hostedDomain }))).toEqual({ userId: user.id, outcome: 'linked' })
  expect((await identitiesOf(user.id)).map((identity) => identity.provider).sort()).toEqual(['github', 'google'])
  expect(await auditOf(user.id)).toMatchObject([
    { action: 'identity.linked', after: { provider: 'google', automatic: true } },
  ])
  // The person is told, in the app (#135).
  expect(await db.select().from(notifications).where(eq(notifications.userId, user.id))).toMatchObject([
    { kind: 'identity.linked', data: { provider: 'google' }, readAt: null },
  ])
})

it('does not link when Google does not run the mailbox', async () => {
  const user = await githubUser('ada@example.com')
  for (const hostedDomain of [null, 'other.test']) {
    await expect(signIn(db, google({ hostedDomain }))).rejects.toMatchObject(refused('account_exists'))
  }
  expect(await identitiesOf(user.id)).toHaveLength(1)
})

it('does not link when no identity reports the address now', async () => {
  await githubUser('ada@example.com', 'moved@example.com')
  await expect(signIn(db, google())).rejects.toMatchObject(refused('account_exists'))
})

it('does not link to a user without identities, or add a second Google account', async () => {
  await db.insert(users).values({ orgId, email: 'bare@example.com', displayName: 'Bare' })
  await expect(signIn(db, google({ email: 'bare@example.com' }))).rejects.toMatchObject(refused('account_exists'))
  await signIn(db, google())
  await expect(signIn(db, google())).rejects.toMatchObject(refused('account_exists'))
})

it('never links GitHub automatically', async () => {
  await signIn(db, google())
  await expect(signIn(db, google({ provider: 'github' }))).rejects.toMatchObject(refused('account_exists'))
})

it('refuses a deleted user', async () => {
  const claims = google()
  const { userId } = await signIn(db, claims)
  await db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, userId))
  await expect(signIn(db, claims)).rejects.toMatchObject(refused('signup_not_allowed'))
  await expect(signIn(db, google())).rejects.toMatchObject(refused('account_exists'))
})

it('creates one user when the same person signs in several times at once', async () => {
  const claims = google()
  const results = await Promise.all(Array.from({ length: 5 }, () => signIn(db, claims)))
  expect(new Set(results.map((result) => result.userId)).size).toBe(1)
  expect(results.filter((result) => result.outcome === 'created')).toHaveLength(1)
})

it('tries again when one account arrives with two addresses at once', async () => {
  const claims = google()
  const results = await Promise.all(
    ['ada@example.com', 'ada.b@example.com'].map((email) => signIn(db, { ...claims, email })),
  )
  expect(new Set(results.map((result) => result.userId)).size).toBe(1)
  expect(await db.select().from(users)).toHaveLength(1)
})

it('answers over HTTP, and logs a failure without the email', async () => {
  const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
  const key = { kty: 'OKP', crv: 'Ed25519', kid: 'k', x: x! } as const
  const issuer = 'http://localhost:3000'
  const token = await new SignJWT()
    .setProtectedHeader({ alg: 'EdDSA', typ: 'adlc+jwt', kid: 'k' })
    .setIssuer(issuer)
    .setAudience('adlc-api-auth')
    .setIssuedAt()
    .setExpirationTime('60s')
    .sign(await importJWK({ ...key, d: d! }, 'EdDSA'))
  const post = (database: typeof db, payload: SignInRequest) =>
    buildApp({ db: database, publicKeys: [key], issuer }).inject({
      method: 'POST',
      url: '/internal/auth/sign-in',
      headers: { authorization: `Bearer ${token}` },
      payload,
    })

  const created = await post(db, google())
  expect([created.statusCode, created.json()]).toEqual([
    200,
    { userId: expect.any(String), outcome: 'created', sessionId: expect.any(String) },
  ])
  const denied = await post(db, google({ email: 'eve@evil.test' }))
  expect([denied.statusCode, denied.json().error]).toEqual([403, 'signup_not_allowed'])

  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const closed = openDb(database.url)
  await closed.close()
  const failed = await post(closed.db, google())
  expect([failed.statusCode, failed.json().error]).toEqual([502, 'sign_in_failed'])
  expect(log).toHaveBeenCalledOnce()
  expect(JSON.stringify(log.mock.calls)).not.toContain('ada@example.com')
  log.mockRestore()
})

it('creates a user on a first GitHub sign-in, and knows them by the account id', async () => {
  const claims = google({ provider: 'github', providerAccountId: '583231', hostedDomain: null })
  const { userId, outcome } = await signIn(db, claims)
  expect(outcome).toBe('created')
  expect(await identitiesOf(userId)).toMatchObject([{ provider: 'github', providerAccountId: '583231' }])
  expect(await signIn(db, claims)).toEqual({ userId, outcome: 'returning' })
})
