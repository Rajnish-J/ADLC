// The limits over HTTP, with real callers.
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { importJWK, SignJWT } from 'jose'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { openTestApi } from '../../../tests/apiProject.js'
import { buildApp } from './app.js'
import { createSession, hashSessionId } from './auth/sessions.js'
import { createAccessToken } from './auth/tokens.js'
import { FAILURE_LIMIT, ROUTE_LIMITS } from './rateLimit.js'

const ISSUER = 'http://localhost:3000'
const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
const publicKey = { kty: 'OKP', crv: 'Ed25519', kid: 'k', x: x! } as const

let api: Awaited<ReturnType<typeof openTestApi>>
let app: ReturnType<typeof buildApp>

beforeAll(async () => {
  // Stops the clock of the limits, and no other: a slow database must not give calls back during a test.
  vi.useFakeTimers({ toFake: ['performance'] })
  api = await openTestApi()
})
beforeEach(async () => {
  await app?.close()
  await api.reset()
  // A new one, so that no test starts with the counts of another.
  app = buildApp({ db: api.db, publicKeys: [publicKey], issuer: ISSUER })
})
afterAll(async () => {
  vi.useRealTimers()
  await app?.close()
  await api?.close()
})

async function person() {
  const { id: userId, caller } = await api.person(null)
  const actor = { userId, orgId: caller.me.organization.id, authMethod: 'session' } as const
  const newToken = async () =>
    `Bearer ${(await createAccessToken(api.db, actor, { name: 'Test', expiresInDays: 30 })).token}`
  return { userId, newToken }
}

async function webBearer(userId: string, sid: string) {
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

type Method = 'GET' | 'POST'
const call = (method: Method, path: string, authorization?: string) =>
  app.inject({ method, url: `/api/v1${path}`, headers: authorization ? { authorization } : {} })

/** The statuses of many calls at once, without repeats. */
async function statuses(count: number, one: () => ReturnType<typeof call>) {
  return [...new Set((await Promise.all(Array.from({ length: count }, one))).map(({ statusCode }) => statusCode))]
}

function expectRefused(response: Awaited<ReturnType<typeof call>>, maxWait: number) {
  expect([response.statusCode, response.json().error]).toEqual([429, 'rate_limited'])
  const wait = Number(response.headers['retry-after'])
  expect(wait).toBeGreaterThan(0)
  expect(wait).toBeLessThanOrEqual(maxWait)
}

it.each([
  ['chat turns', 'chat', `/chat/sessions/${randomUUID()}/turns`, `/chat/sessions/${randomUUID()}/approvals`, 400],
  ['repository syncs', 'sync', '/projects/NOPE/repository/sync', '/projects/NOPE/repository', 503],
] as const)('limits %s per person', async (_name, limit, path, sameLimit, answer) => {
  const { max, seconds } = ROUTE_LIMITS[limit]
  const [ada, bob] = [await person(), await person()]
  const token = await ada.newToken()
  expect(await statuses(max, () => call('POST', path, token))).toEqual([answer])
  expectRefused(await call('POST', path, token), seconds / max)
  expectRefused(await call('POST', sameLimit, token), seconds / max)
  // Another token is still the same person.
  expectRefused(await call('POST', path, await ada.newToken()), seconds / max)
  expect((await call('GET', '/me', token)).statusCode).toBe(200)
  expect((await call('POST', path, await bob.newToken())).statusCode).toBe(answer)
})

it('refuses an address that keeps sending bad tokens', async () => {
  const good = await (await person()).newToken()
  expect(await statuses(FAILURE_LIMIT.max * 2, () => call('GET', '/platform', good))).toEqual([200])
  const bad = [undefined, 'Bearer nonsense', `Bearer adlc_${'a'.repeat(43)}`]
  let sent = 0
  expect(await statuses(FAILURE_LIMIT.max, () => call('GET', '/me', bad[sent++ % bad.length]))).toEqual([401])
  for (const authorization of bad) expectRefused(await call('GET', '/me', authorization), 2)
  expectRefused(await call('GET', '/me', good), 2)
  const elsewhere = { method: 'GET', url: '/api/v1/me', remoteAddress: '192.0.2.1' } as const
  expect((await app.inject({ ...elsewhere, headers: { authorization: good } })).statusCode).toBe(200)
})

it('never holds the calls of the web app against its address', async () => {
  const { userId } = await person()
  const live = await webBearer(userId, hashSessionId(await createSession(api.db, userId)))
  const ended = await webBearer(userId, 'a'.repeat(64))
  expect(await statuses(FAILURE_LIMIT.max * 2, () => call('GET', '/me', ended))).toEqual([401])
  expect(await statuses(FAILURE_LIMIT.max, () => call('GET', '/me', 'Bearer nonsense'))).toEqual([401])
  expectRefused(await call('GET', '/me', 'Bearer nonsense'), 2)
  expect((await call('GET', '/me', live)).statusCode).toBe(200)
})
