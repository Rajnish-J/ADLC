import { generateKeyPairSync } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { finishGitHubSignIn, startGitHubSignIn } from './github.ts'
import { startGoogleSignIn } from './google.ts'

vi.mock('server-only', () => ({}))

const WEB = 'https://adlc.example.com'
const SECRET = 'github-client-secret'
const USER = { userId: '7f0c1f0e-3a63-4a39-9f0c-0b7f1c1c2a11', outcome: 'created', sessionId: 's'.repeat(43) }

let apiResponse: () => Response
let apiCalls: { headers: Headers; body: unknown }[]

beforeEach(() => {
  const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
  vi.stubEnv('AUTH_MODE', 'oauth')
  vi.stubEnv('AUTH_SESSION_SECRET', 'a-session-secret-of-32-characters')
  vi.stubEnv('WEB_URL', WEB)
  vi.stubEnv('API_URL', 'http://api.internal:4000')
  vi.stubEnv('GITHUB_CLIENT_ID', 'client-id')
  vi.stubEnv('GITHUB_CLIENT_SECRET', SECRET)
  vi.stubEnv('GOOGLE_CLIENT_ID', 'google-client-id')
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'google-client-secret')
  vi.stubEnv('AUTH_SIGNING_KEY', JSON.stringify({ kty: 'OKP', crv: 'Ed25519', kid: 'web-1', x, d }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  apiResponse = () => Response.json(USER)
  apiCalls = []
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.url === 'http://api.internal:4000/internal/auth/sign-in') {
      apiCalls.push({ headers: request.headers, body: await request.json() })
      return apiResponse()
    }
    // Above all not to GitHub.
    throw new Error(`Unexpected request to ${request.url}`)
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function start(query = '') {
  const response = await startGitHubSignIn(new Request(`${WEB}/api/auth/github/start${query}`))
  const cookie = response.headers.get('set-cookie') ?? ''
  const url = new URL(response.headers.get('location') ?? 'about:blank')
  return { response, cookie, url, state: url.searchParams.get('state') ?? '' }
}

function callback(cookie: string, params: Record<string, string>): Promise<Response> {
  const url = `${WEB}/api/auth/github/callback?${new URLSearchParams(params)}`
  return finishGitHubSignIn(new Request(url, { headers: { cookie: cookie.split(';')[0]! } }))
}

async function signIn(query = '') {
  const { cookie, state } = await start(query)
  return callback(cookie, { state, code: 'the-code' })
}

async function expectError(response: Response, status: number, error: string) {
  expect(response.status).toBe(status)
  expect(await response.json()).toEqual({ error, message: expect.any(String) })
  expect(response.headers.get('set-cookie')).toMatch(/^__Host-adlc_oauth=; Path=\/; Max-Age=0;/)
}

it('starts with state, PKCE, a protected cookie and no scope', async () => {
  const { response, cookie, url, state } = await start()
  expect(response.status).toBe(302)
  expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize')
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    client_id: 'client-id',
    redirect_uri: `${WEB}/api/auth/github/callback`,
    code_challenge_method: 'S256',
  })
  expect(url.searchParams.has('scope')).toBe(false)
  expect(url.searchParams.get('code_challenge')).toHaveLength(43)
  expect(state.length).toBeGreaterThan(30)
  expect(cookie).toMatch(/^__Host-adlc_oauth=[\w-]+; Path=\/; Max-Age=600; HttpOnly; SameSite=Lax; Secure$/)
})

it('gives the code to the API, which alone talks to GitHub, and returns to the path', async () => {
  const response = await signIn('?returnTo=/projects/1')
  expect(response.status).toBe(302)
  expect(response.headers.get('location')).toBe(`${WEB}/projects/1`)
  expect(response.headers.get('set-cookie')).toMatch(/Max-Age=0/)
  expect(apiCalls.map((call) => call.body)).toEqual([
    { provider: 'github', code: 'the-code', codeVerifier: expect.stringMatching(/^[\w-]{43}$/) },
  ])
})

it('reports denied consent', async () => {
  const { cookie, state } = await start()
  await expectError(await callback(cookie, { state, error: 'access_denied' }), 403, 'consent_denied')
})

it('refuses a wrong state, an expired flow and a flow started with Google', async () => {
  const { cookie, state } = await start()
  await expectError(await callback(cookie, { state: 'forged', code: 'c' }), 400, 'state_invalid')
  await expectError(await callback('', { state, code: 'c' }), 400, 'state_expired')

  const google = await startGoogleSignIn(new Request(`${WEB}/api/auth/google/start`))
  const googleState = new URL(google.headers.get('location')!).searchParams.get('state')!
  const googleCookie = google.headers.get('set-cookie')!
  await expectError(await callback(googleCookie, { state: googleState, code: 'c' }), 400, 'state_invalid')

  vi.useFakeTimers({ now: Date.now() + 601_000, toFake: ['Date'] })
  await expectError(await callback(cookie, { state, code: 'c' }), 400, 'state_expired')
  expect(apiCalls).toEqual([])
})

it.each(['30', null])('passes on a rate limit of GitHub, with a wait of %s', async (wait) => {
  apiResponse = () =>
    Response.json(
      { error: 'provider_rate_limited', message: 'x' },
      { status: 429, headers: wait ? { 'retry-after': wait } : {} },
    )
  const response = await signIn()
  expect(response.headers.get('retry-after')).toBe(wait)
  await expectError(response, 429, 'provider_rate_limited')
})

it('passes on a refusal from the API', async () => {
  apiResponse = () => Response.json({ error: 'account_exists', message: 'x' }, { status: 409 })
  await expectError(await signIn(), 409, 'account_exists')
})

it.each([
  ['AUTH_MODE', 'dev'],
  ['GITHUB_CLIENT_ID', ''],
  ['AUTH_SIGNING_KEY', ''],
])('is not available with %s=%j', async (name, value) => {
  vi.stubEnv(name, value)
  // Dev mode only starts on a local address.
  if (name === 'AUTH_MODE') vi.stubEnv('WEB_URL', 'http://localhost:3000')
  if (name === 'GITHUB_CLIENT_ID') vi.stubEnv('GITHUB_CLIENT_SECRET', '')
  const { response } = await start()
  expect(response.status).toBe(503)
  expect(await response.json()).toMatchObject({ error: 'not_configured' })
})

it('never gives the browser or the log a secret', async () => {
  const seen: string[] = []
  const keep = async (response: Response) => {
    const cookies = response.headers.get('set-cookie') ?? ''
    const decoded = Buffer.from(/=([^;]*)/.exec(cookies)?.[1] ?? '', 'base64url').toString()
    seen.push(JSON.stringify([...response.headers]), decoded, await response.text())
  }
  await keep((await start()).response)
  await keep(await signIn())
  const internalToken = apiCalls[0]!.headers.get('authorization')!.replace('Bearer ', '')
  apiResponse = () => Response.json({ error: SECRET }, { status: 500 })
  await keep(await signIn())
  const log = JSON.stringify(vi.mocked(console.error).mock.calls)
  const signingKey = JSON.parse(process.env.AUTH_SIGNING_KEY!).d
  for (const secret of [SECRET, internalToken, signingKey]) {
    expect(seen.join('\n') + log).not.toContain(secret)
  }
})
