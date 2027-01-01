import { generateKeyPairSync } from 'node:crypto'
import { decodeJwt } from 'jose'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { forwardToApi } from './forward.ts'
import { getFromApi } from './getFromApi.ts'
import { getMe } from './getMe.ts'
import { readSession, sessionCookie, sessionHash } from './sessionCookie.ts'
import { signOut, signOutEverywhere } from './signOut.ts'

vi.mock('server-only', () => ({}))
let pageCookie = ''
const requestHeaders = vi.fn(async () => new Headers({ cookie: pageCookie }))
vi.mock('next/headers.js', () => ({ headers: () => requestHeaders() }))
vi.mock('next/navigation.js', () => ({
  notFound: () => {
    throw new Error('not found')
  },
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`)
  },
}))

const WEB = 'https://adlc.example.com'
const API = 'http://api.internal:4000'
const SECRET = 'a-session-secret-of-32-characters'
const SESSION = { sessionId: 'a'.repeat(43), userId: '7f0c1f0e-3a63-4a39-9f0c-0b7f1c1c2a11' }

let calls: { url: string; method: string; headers: Headers; body: string }[]
let apiResponse: () => Response

beforeEach(() => {
  const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
  vi.stubEnv('WEB_URL', WEB)
  vi.stubEnv('API_URL', API)
  vi.stubEnv('AUTH_SESSION_SECRET', SECRET)
  vi.stubEnv('AUTH_SIGNING_KEY', JSON.stringify({ kty: 'OKP', crv: 'Ed25519', kid: 'web-1', x, d }))
  calls = []
  apiResponse = () => Response.json({ ok: true })
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    calls.push({ url: request.url, method: request.method, headers: request.headers, body: await request.text() })
    return apiResponse()
  })
  pageCookie = ''
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const signedIn = async () => (await sessionCookie(WEB, SECRET, SESSION)).split(';')[0]!
const request = (path: string, init: RequestInit = {}) => new Request(`${WEB}${path}`, init)
const claimsSent = () => decodeJwt(calls[0]!.headers.get('authorization')!.replace('Bearer ', ''))

it('keeps the session in an encrypted __Host- cookie', async () => {
  const cookie = await sessionCookie(WEB, SECRET, SESSION)
  expect(cookie).toMatch(/^__Host-adlc_session=[\w.-]+; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure$/)
  for (const part of cookie.split('=')[1]!.split(';')[0]!.split('.')) {
    const text = Buffer.from(part, 'base64url').toString()
    expect(text).not.toContain(SESSION.sessionId)
    expect(text).not.toContain(SESSION.userId)
  }
  expect(await readSession(WEB, SECRET, cookie.split(';')[0]!)).toEqual(SESSION)
})

it('drops Secure and the prefix only for local http outside production', async () => {
  const local = 'http://localhost:3000'
  expect(await sessionCookie(local, SECRET, SESSION)).toMatch(/^adlc_session=.*SameSite=Lax$/)
  vi.stubEnv('NODE_ENV', 'production')
  expect(await sessionCookie(local, SECRET, SESSION)).toMatch(/^__Host-adlc_session=.*; Secure$/)
})

it('rejects a tampered, foreign or expired cookie', async () => {
  const cookie = await signedIn()
  const parts = cookie.split('.')
  parts[3] = `${parts[3]![0] === 'A' ? 'B' : 'A'}${parts[3]!.slice(1)}`
  expect(await readSession(WEB, SECRET, parts.join('.'))).toBeNull()
  expect(await readSession(WEB, 'another-secret-of-32-characters!!', cookie)).toBeNull()
  expect(await readSession(WEB, SECRET, '__Host-adlc_session=nonsense')).toBeNull()
  expect(await readSession(WEB, SECRET, null)).toBeNull()
  vi.useFakeTimers({ now: Date.now() + 31 * 86_400_000, toFake: ['Date'] })
  expect(await readSession(WEB, SECRET, cookie)).toBeNull()
})

it('forwards to the API with a short-lived bearer instead of the cookie', async () => {
  const cookie = await signedIn()
  apiResponse = () => Response.json({ id: 1 }, { headers: { 'set-cookie': 'a=b' } })
  const response = await forwardToApi(
    request('/api/v1/me?full=1', { headers: { cookie, authorization: 'Bearer forged', 'x-forwarded-host': 'evil' } }),
  )
  expect([response.status, await response.json()]).toEqual([200, { id: 1 }])
  expect(response.headers.get('set-cookie')).toBeNull()
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(calls[0]).toMatchObject({ url: `${API}/api/v1/me?full=1`, method: 'GET' })
  expect(calls[0]!.headers.get('cookie')).toBeNull()
  expect(calls[0]!.headers.get('x-forwarded-host')).toBeNull()
  const { aud, iss, sub, sid, iat, exp } = claimsSent()
  expect({ aud, iss, sub, sid, lifetime: exp! - iat! }).toEqual({
    aud: 'adlc-api',
    iss: WEB,
    sub: SESSION.userId,
    sid: sessionHash(SESSION.sessionId),
    lifetime: 300,
  })
})

it('forwards the body of a mutation', async () => {
  const headers = { cookie: await signedIn(), 'content-type': 'application/json' }
  await forwardToApi(request('/api/v1/things', { method: 'POST', headers, body: '{"a":1}' }))
  expect(calls[0]).toMatchObject({ method: 'POST', body: '{"a":1}' })
})

it.each([
  '/api/v1/internal/auth/sign-out',
  '/api/v1/INTERNAL/auth/sign-out',
  '/api/v1/%69nternal/auth/sign-out',
  '/api/v1//internal/auth/sign-out',
  '/api/v1/a/..%2Finternal',
  '/api/v1/a%5C..%5Cinternal',
  '/api/v1/%252e%252e/internal',
])('never forwards %s', async (path) => {
  const response = await forwardToApi(request(path, { headers: { cookie: await signedIn() } }))
  expect(response.status).toBe(404)
  expect(calls).toEqual([])
})

it('answers 401 without a session, and passes on a 401 from the API', async () => {
  expect((await forwardToApi(request('/api/v1/me'))).status).toBe(401)
  expect(calls).toEqual([])
  apiResponse = () => Response.json({ error: 'unauthorized' }, { status: 401 })
  const response = await forwardToApi(request('/api/v1/me', { headers: { cookie: await signedIn() } }))
  expect(response.status).toBe(401)
  expect(response.headers.get('location')).toBeNull()
})

it('passes on when to try again after too many requests', async () => {
  apiResponse = () => Response.json({ error: 'rate_limited' }, { status: 429, headers: { 'retry-after': '20' } })
  const response = await forwardToApi(request('/api/v1/me', { headers: { cookie: await signedIn() } }))
  expect([response.status, response.headers.get('retry-after')]).toEqual([429, '20'])
})

it('sends a page without a live session to /login, and returns data otherwise', async () => {
  await expect(getFromApi('/me', '/projects')).rejects.toThrow('redirect:/login?returnTo=%2Fprojects')
  expect(calls).toEqual([])
  pageCookie = await signedIn()
  expect(await getFromApi('/me')).toEqual({ ok: true })
  apiResponse = () => new Response(null, { status: 401 })
  await expect(getFromApi('/me', '//evil.example')).rejects.toThrow('redirect:/login?returnTo=%2F')
})

it('gives a page the signed-in person, and sends a dead session to /login', async () => {
  pageCookie = await signedIn()
  const me = {
    user: { id: SESSION.userId, email: 'ada@example.com', displayName: 'Ada', avatarUrl: null, orgRole: 'member' },
    organization: { id: SESSION.userId, name: 'Test', slug: 'test' },
  }
  apiResponse = () => Response.json(me)
  expect(await getMe('/account')).toEqual(me)
  expect(calls[0]).toMatchObject({ url: `${API}/api/v1/me`, method: 'GET' })
  apiResponse = () => new Response(null, { status: 401 })
  await expect(getMe('/account')).rejects.toThrow('redirect:/login?returnTo=%2Faccount')
})

it('shows the 404 page for what the API does not find', async () => {
  pageCookie = await signedIn()
  apiResponse = () => new Response(null, { status: 404 })
  await expect(getFromApi('/projects/NOPE')).rejects.toThrow('not found')
})

it('reads the request even with nothing configured, so that Next.js never builds the page ahead of time', async () => {
  vi.stubEnv('AUTH_SESSION_SECRET', '')
  requestHeaders.mockClear()
  await expect(getFromApi('/me')).rejects.toThrow('redirect:/login')
  expect(requestHeaders).toHaveBeenCalledOnce()
})

it('signs out: revokes at the API, clears the cookie and goes to /login', async () => {
  apiResponse = () => new Response(null, { status: 204 })
  const response = await signOut(
    request('/api/auth/sign-out', { method: 'POST', headers: { cookie: await signedIn() } }),
  )
  expect(response.status).toBe(303)
  expect(response.headers.get('location')).toBe(`${WEB}/login`)
  expect(response.headers.get('set-cookie')).toMatch(/^__Host-adlc_session=; Path=\/; Max-Age=0;/)
  expect(calls[0]).toMatchObject({ url: `${API}/internal/auth/sign-out`, method: 'POST' })
  expect(JSON.parse(calls[0]!.body)).toEqual({ sid: sessionHash(SESSION.sessionId) })
  expect(claimsSent().aud).toBe('adlc-api-auth')
})

it('clears the cookie even when the API cannot be reached', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  apiResponse = () => Response.error()
  const response = await signOut(
    request('/api/auth/sign-out', { method: 'POST', headers: { cookie: await signedIn() } }),
  )
  expect(response.headers.get('set-cookie')).toMatch(/Max-Age=0/)
  expect(log).toHaveBeenCalledOnce()
  expect(JSON.stringify(log.mock.calls)).not.toContain(SESSION.sessionId)
})

it('exports only POST for sign-out, so a link cannot sign anyone out', async () => {
  expect(Object.keys(await import('../../app/api/auth/sign-out/route.ts'))).toEqual(['POST'])
})

const everywhere = async (fields: Record<string, string>, cookie?: string) =>
  signOutEverywhere(
    request('/api/auth/sign-out-everywhere', {
      method: 'POST',
      headers: cookie ? { cookie } : {},
      body: new URLSearchParams(fields),
    }),
  )

it.each([
  [{ revokeTokens: 'on' } as Record<string, string>, true],
  [{}, false],
])('signs out everywhere with the fields %j', async (fields, revokeTokens) => {
  apiResponse = () => new Response(null, { status: 204 })
  const response = await everywhere(fields, await signedIn())
  expect([response.status, response.headers.get('location')]).toEqual([303, `${WEB}/login`])
  expect(response.headers.get('set-cookie')).toContain('Max-Age=0')
  expect(calls[0]!.url).toBe(`${API}/internal/auth/sign-out-everywhere`)
  expect(JSON.parse(calls[0]!.body)).toEqual({ sid: sessionHash(SESSION.sessionId), revokeTokens })
})

it.each([
  [401, 401],
  [502, 502],
])('does not claim to have signed out everywhere when the API answers %i', async (apiStatus, status) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  apiResponse = () => new Response(null, { status: apiStatus })
  const response = await everywhere({ revokeTokens: 'on' }, await signedIn())
  expect(response.status).toBe(status)
  expect(response.headers.get('set-cookie')).toBeNull()
})

it('cannot sign out everywhere without a session', async () => {
  expect((await everywhere({})).status).toBe(401)
  expect(calls).toEqual([])
})

/** An API that answers with an open stream after `delay`, and says when its caller gave up. */
function streamingApi(delay = 0) {
  const signals: AbortSignal[] = []
  vi.stubGlobal('fetch', (_url: URL, { signal }: { signal: AbortSignal }) => {
    signals.push(signal)
    return new Promise<Response>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')))
      setTimeout(() => {
        const headers = {
          'content-type': 'text/event-stream; charset=utf-8',
          'content-disposition': 'attachment; filename="shop-main.zip"',
        }
        resolve(new Response(new ReadableStream(), { headers }))
      }, delay)
    })
  })
  return signals
}

it('keeps the event stream open past the time limit, until the browser leaves', async () => {
  const headers = { cookie: await signedIn() }
  const signals = streamingApi()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const browser = new AbortController()
  const pending = forwardToApi(request('/api/v1/events', { headers, signal: browser.signal }))
  await vi.waitFor(() => expect(signals).toHaveLength(1))
  await vi.advanceTimersByTimeAsync(1)
  const response = await pending
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8')
  expect(response.headers.get('cache-control')).toBe('no-store, no-transform')

  await vi.advanceTimersByTimeAsync(120_000)
  expect(signals[0]!.aborted).toBe(false)
  browser.abort()
  expect(signals[0]!.aborted).toBe(true)
})

it('passes on a large zip for as long as it takes, with its name', async () => {
  const headers = { cookie: await signedIn() }
  const signals = streamingApi()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const pending = forwardToApi(request('/api/v1/projects/DEMO/repository/archive?branch=main', { headers }))
  await vi.waitFor(() => expect(signals).toHaveLength(1))
  await vi.advanceTimersByTimeAsync(1)
  const response = await pending
  expect(response.headers.get('content-disposition')).toBe('attachment; filename="shop-main.zip"')
  await vi.advanceTimersByTimeAsync(120_000)
  expect(signals[0]!.aborted).toBe(false)
})

it('gives up on an event stream that does not open in time', async () => {
  const headers = { cookie: await signedIn() }
  const signals = streamingApi(60_000)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const pending = forwardToApi(request('/api/v1/events', { headers }))
  await vi.waitFor(() => expect(signals).toHaveLength(1))
  await vi.advanceTimersByTimeAsync(30_000)
  expect((await pending).status).toBe(502)
})

it('keeps the time limit for every other request', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout')
  await forwardToApi(request('/api/v1/me', { headers: { cookie: await signedIn() } }))
  expect(timeout).toHaveBeenCalledWith(30_000)
})

it.each(['turns', 'approvals'])('keeps the answer of an assistant open past the time limit (%s)', async (action) => {
  const headers = { cookie: await signedIn(), origin: 'http://localhost:3000', 'content-type': 'application/json' }
  const signals = streamingApi()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const browser = new AbortController()
  const path = `/api/v1/chat/sessions/0b8f6d3e-0000-4000-8000-000000000000/${action}`
  const pending = forwardToApi(request(path, { method: 'POST', headers, body: '{}', signal: browser.signal }))
  await vi.waitFor(() => expect(signals).toHaveLength(1))
  await vi.advanceTimersByTimeAsync(1)
  const response = await pending
  expect(response.headers.get('cache-control')).toBe('no-store, no-transform')
  await vi.advanceTimersByTimeAsync(120_000)
  expect(signals[0]!.aborted).toBe(false)
  browser.abort()
  expect(signals[0]!.aborted).toBe(true)
})

it.each(['/chat/sessions', '/chat/drafts/1/submit', '/projects/DEMO/stories/turns'])(
  'keeps the time limit for a POST to %s',
  async (path) => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    await forwardToApi(request(`/api/v1${path}`, { method: 'POST', headers: { cookie: await signedIn() }, body: '{}' }))
    expect(timeout).toHaveBeenCalledWith(30_000)
  },
)
