// Signing in with GitHub through the internal route, with a stand-in for GitHub: the account is connected as well.
import { generateKeyPairSync } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { importJWK, SignJWT } from 'jose'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { buildApp } from '../app.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { auditLog, githubUserTokens, organizationEmailDomains, organizations, users } from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { EventBus } from '../events/bus.js'
import { CredentialCipher } from '../repos/cipher.js'
import { GitHubClient } from '../repos/github.js'
import { RepoSyncRunner } from '../repos/jobs.js'
import { userAccessToken } from '../repos/userTokens.js'

const ISSUER = 'http://localhost:3000'
const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
const key = { kty: 'OKP', crv: 'Ed25519', kid: 'k', x: x! } as const
const vault = new CredentialCipher(Buffer.alloc(32, 1).toString('base64'))

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let db: ReturnType<typeof openDb>['db']

let expiring: boolean
let given: number
const fakeGitHub: typeof fetch = async (input) => {
  const url = String(input)
  if (url === 'https://github.com/login/oauth/access_token') {
    given++
    const token = { access_token: `ghu_access${given}` }
    return Response.json(
      expiring
        ? {
            ...token,
            expires_in: 28_800,
            refresh_token: `ghr_refresh${given}`,
            refresh_token_expires_in: 15_000_000,
          }
        : token,
    )
  }
  if (url.startsWith('https://api.github.com/user/emails')) {
    return Response.json([{ email: 'ada@example.com', primary: true, verified: true }])
  }
  return Response.json({ id: 583231, login: 'ada', name: 'Ada' })
}

beforeAll(async () => {
  database = await createTestDatabase()
  connection = openDb(database.url)
  db = connection.db
  await runMigrations(db)
  const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
  await db.insert(organizationEmailDomains).values({ domain: 'example.com', orgId: org!.id })
})
afterAll(async () => {
  await connection?.close()
  await database?.drop()
})
beforeEach(async () => {
  await db.delete(users)
  expiring = true
  given = 0
})

async function open(cipher: CredentialCipher | null = vault) {
  const deps = {
    db,
    bus: new EventBus(),
    github: new GitHubClient({ fetch: fakeGitHub }),
    cipher,
    userAuth: { client: { clientId: 'id', clientSecret: 'secret' }, redirectUri: `${ISSUER}/cb` },
  }
  const app = buildApp({ db, publicKeys: [key], issuer: ISSUER }, { repoSync: new RepoSyncRunner(deps) })
  const token = await new SignJWT()
    .setProtectedHeader({ alg: 'EdDSA', typ: 'adlc+jwt', kid: 'k' })
    .setIssuer(ISSUER)
    .setAudience('adlc-api-auth')
    .setIssuedAt()
    .setExpirationTime('60s')
    .sign(await importJWK({ ...key, d: d! }, 'EdDSA'))
  const signIn = () =>
    app.inject({
      method: 'POST',
      url: '/internal/auth/sign-in',
      headers: { authorization: `Bearer ${token}` },
      payload: { provider: 'github', code: 'the-code', codeVerifier: 'v'.repeat(43) },
    })
  return { deps, signIn }
}
const auditOf = async (userId: string) =>
  (await db.select().from(auditLog).where(eq(auditLog.targetId, userId))).map(({ action }) => action)

it('connects the account, and never gives a token to the web app', async () => {
  const { deps, signIn } = await open()
  const response = await signIn()
  expect([response.statusCode, response.json()]).toEqual([
    200,
    { userId: expect.any(String), outcome: 'created', sessionId: expect.any(String) },
  ])
  expect(response.body).not.toMatch(/gh[ur]_/)
  const { userId } = response.json<{ userId: string }>()

  const [row] = await db.select().from(githubUserTokens)
  expect(row).toMatchObject({ userId, githubAccountId: '583231', refreshTokenEnc: expect.stringMatching(/^v2:/) })
  // What a commit asks for.
  expect(await userAccessToken(deps, userId)).toBe('ghu_access1')
  // After a restart, with what is stored.
  expect(await userAccessToken({ ...deps, github: new GitHubClient({ fetch: fakeGitHub }) }, userId)).toBe(
    'ghu_access2',
  )
  expect(await auditOf(userId)).toEqual(['user.created', 'user.signed_in', 'github.authorized'])
  expect(JSON.stringify(await db.select().from(auditLog))).not.toMatch(/gh[ur]_/)
})

it('keeps the newest token at the next sign-in, and records the connection once', async () => {
  const { deps, signIn } = await open()
  const { userId } = (await signIn()).json<{ userId: string }>()
  expect((await signIn()).json()).toMatchObject({ userId, outcome: 'returning' })
  expect(await userAccessToken(deps, userId)).toBe('ghu_access2')
  expect((await auditOf(userId)).filter((action) => action === 'github.authorized')).toHaveLength(1)
})

it.each([
  ['a vault', () => open(null)],
  [
    'tokens that expire',
    () => {
      expiring = false
      return open()
    },
  ],
])('signs in without %s, and is then not connected', async (_name, start) => {
  expect((await (await start()).signIn()).statusCode).toBe(200)
  expect(await db.select().from(githubUserTokens)).toEqual([])
})

it('signs in, but does not take a GitHub account that somebody else connected', async () => {
  const [org] = await db.select().from(organizations)
  const [other] = await db
    .insert(users)
    .values({ orgId: org!.id, email: 'other@example.com', displayName: 'Other' })
    .returning()
  await db.insert(githubUserTokens).values({
    userId: other!.id,
    githubAccountId: '583231',
    refreshTokenEnc: 'v2:x',
    refreshExpiresAt: new Date(Date.now() + 1000),
  })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect((await (await open()).signIn()).statusCode).toBe(200)
  expect(await db.select().from(githubUserTokens)).toMatchObject([{ userId: other!.id }])
  expect(JSON.stringify(log.mock.calls)).toContain('github_account_in_use')
  log.mockRestore()
})
