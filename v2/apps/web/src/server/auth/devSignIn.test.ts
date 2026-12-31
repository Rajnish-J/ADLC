import { generateKeyPairSync } from 'node:crypto'
import { decodeJwt } from 'jose'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { devSignIn } from './devSignIn.ts'
import { readSession, sessionCookie, sessionHash } from './sessionCookie.ts'

vi.mock('server-only', () => ({}))

const WEB = 'http://localhost:3000'
const SECRET = 'a-session-secret-of-32-characters'
const USER = '7f0c1f0e-3a63-4a39-9f0c-0b7f1c1c2a11'
const SESSION = { sessionId: 'b'.repeat(43), userId: USER }

let calls: { url: string; headers: Headers; body: unknown }[]
let apiResponse: () => Response

beforeEach(() => {
  const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
  vi.stubEnv('AUTH_MODE', 'dev')
  vi.stubEnv('WEB_URL', WEB)
  vi.stubEnv('API_URL', 'http://api.internal:4000')
  vi.stubEnv('AUTH_SESSION_SECRET', SECRET)
  vi.stubEnv('AUTH_SIGNING_KEY', JSON.stringify({ kty: 'OKP', crv: 'Ed25519', kid: 'web-1', x, d }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  calls = []
  apiResponse = () => Response.json(SESSION)
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    calls.push({ url: request.url, headers: request.headers, body: await request.json() })
    return apiResponse()
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const submit = (fields: Record<string, string>, cookie = '') =>
  devSignIn(
    new Request(`${WEB}/api/auth/dev/sign-in`, {
      method: 'POST',
      headers: { cookie },
      body: new URLSearchParams(fields),
    }),
  )

it('signs in the chosen user with an ordinary session cookie', async () => {
  const response = await submit({ userId: USER, returnTo: '/account' })
  expect([response.status, response.headers.get('location')]).toEqual([303, `${WEB}/account`])
  const cookie = response.headers.get('set-cookie')!.split(';')[0]!
  expect(await readSession(WEB, SECRET, cookie)).toEqual(SESSION)
  expect(calls[0]).toMatchObject({ url: 'http://api.internal:4000/internal/auth/dev-sign-in', body: { userId: USER } })
  expect(decodeJwt(calls[0]!.headers.get('authorization')!.replace('Bearer ', '')).aud).toBe('adlc-api-auth')
})

it('ends the session the browser had before', async () => {
  const previous = { sessionId: 'a'.repeat(43), userId: USER }
  await submit({ userId: USER }, (await sessionCookie(WEB, SECRET, previous)).split(';')[0]!)
  expect(calls[0]!.body).toEqual({ userId: USER, previousSid: sessionHash(previous.sessionId) })
})

it.each(['https://evil.example', '//evil.example', ''])('goes home instead of to %j', async (returnTo) => {
  const response = await submit({ userId: USER, returnTo })
  expect(response.headers.get('location')).toBe(`${WEB}/`)
})

it('is not there in oauth mode', async () => {
  vi.stubEnv('AUTH_MODE', 'oauth')
  const response = await submit({ userId: USER })
  expect([response.status, response.headers.get('set-cookie'), calls]).toEqual([404, null, []])
})

it('does not start in production', async () => {
  vi.stubEnv('NODE_ENV', 'production')
  await expect(submit({ userId: USER })).rejects.toThrow('AUTH_MODE=dev needs NODE_ENV')
  expect(calls).toEqual([])
})

it('asks for a user, and reports a refusal without a cookie', async () => {
  expect((await submit({})).status).toBe(400)
  apiResponse = () => Response.json({ error: 'signup_not_allowed' }, { status: 403 })
  const response = await submit({ userId: USER })
  expect([response.status, response.headers.get('set-cookie')]).toEqual([502, null])
})

it('says so when sessions are not configured', async () => {
  vi.stubEnv('AUTH_SIGNING_KEY', '')
  expect((await submit({ userId: USER })).status).toBe(503)
})
