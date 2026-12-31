import { generateKeyPairSync } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { finishGitHubSignIn, startGitHubSignIn } from './github.ts'
import { startGoogleSignIn } from './google.ts'

vi.mock('server-only', () => ({}))

const WEB = 'https://adlc.example.com'
const SECRET = 'github-client-secret'
const ACCESS_TOKEN = 'ghu_access-token'
const USER = { userId: '7f0c1f0e-3a63-4a39-9f0c-0b7f1c1c2a11', outcome: 'created', sessionId: 's'.repeat(43) }
const PROFILE = {
  id: 583231,
  login: 'ada',
  name: 'Ada Lovelace',
  email: null,
  avatar_url: 'https://avatars.example.com/u/583231',
}
const EMAILS = [
  { email: 'old@example.org', primary: false, verified: true },
  { email: 'Ada@example.com', primary: true, verified: true },
]

let tokenResponse: () => Response
let userResponse: () => Response
let emailsResponse: () => Response
let apiResponse: () => Response
let apiCalls: { headers: Headers; body: unknown }[]
let gitHubRequests: Request[]
let tokenRequest: URLSearchParams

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
  tokenResponse = () => Response.json({ access_token: ACCESS_TOKEN, token_type: 'bearer', scope: '' })
  userResponse = () => Response.json(PROFILE)
  emailsResponse = () => Response.json(EMAILS)
  apiResponse = () => Response.json(USER)
  apiCalls = []
  gitHubRequests = []
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.url === 'http://api.internal:4000/internal/auth/sign-in') {
      apiCalls.push({ headers: request.headers, body: await request.json() })
      return apiResponse()
    }
    gitHubRequests.push(request)
    if (request.url === 'https://github.com/login/oauth/access_token') {
      tokenRequest = new URLSearchParams(await request.text())
      return tokenResponse()
    }
    if (request.url === 'https://api.github.com/user') return userResponse()
    if (request.url === 'https://api.github.com/user/emails?per_page=100') return emailsResponse()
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

it('signs in for the first time: exchanges the code, reads the account and returns to the path', async () => {
  const response = await signIn('?returnTo=/projects/1')
  expect(response.status).toBe(302)
  expect(response.headers.get('location')).toBe(`${WEB}/projects/1`)
  expect(response.headers.get('set-cookie')).toMatch(/Max-Age=0/)
  expect(Object.fromEntries(tokenRequest)).toEqual({
    client_id: 'client-id',
    client_secret: SECRET,
    code: 'the-code',
    redirect_uri: `${WEB}/api/auth/github/callback`,
    code_verifier: expect.stringMatching(/^[\w-]{43}$/),
  })
  for (const request of gitHubRequests.slice(1)) {
    expect(request.headers.get('authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
    expect(request.headers.get('user-agent')).toBe('adlc')
  }
  expect(apiCalls.map((call) => call.body)).toEqual([
    {
      provider: 'github',
      providerAccountId: '583231',
      email: 'Ada@example.com',
      emailVerified: true,
      hostedDomain: null,
      displayName: 'Ada Lovelace',
      avatarUrl: PROFILE.avatar_url,
    },
  ])
})

it('takes the primary verified address, not the public one on the profile', async () => {
  userResponse = () => Response.json({ ...PROFILE, email: 'public@example.net' })
  expect((await signIn()).status).toBe(302)
  expect(apiCalls[0]!.body).toMatchObject({ email: 'Ada@example.com' })
})

it('uses the login when there is no name, and drops an unusable picture', async () => {
  userResponse = () => Response.json({ ...PROFILE, name: null, avatar_url: 'data:text/html,x' })
  expect((await signIn()).status).toBe(302)
  expect(apiCalls[0]!.body).toMatchObject({ displayName: 'ada', avatarUrl: null })
})

it.each([
  ['no address', []],
  ['an unverified primary address', [{ email: 'a@example.com', primary: true, verified: false }]],
  ['only a verified secondary address', [{ email: 'a@example.com', primary: false, verified: true }]],
])('refuses an account with %s', async (_name, emails) => {
  emailsResponse = () => Response.json(emails)
  await expectError(await signIn(), 403, 'email_unverified')
  expect(apiCalls).toEqual([])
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
  expect(gitHubRequests).toEqual([])
})

it.each<[string, () => Response]>([
  ['an error in a 200 answer', () => Response.json({ error: 'bad_verification_code' })],
  ['an error status', () => Response.json({ error: 'x' }, { status: 401 })],
  ['a body that is not JSON', () => new Response('<html>')],
  ['no answer', () => Response.error()],
])('reports a code exchange with %s', async (_name, response) => {
  tokenResponse = response
  await expectError(await signIn(), 502, 'provider_error')
  expect(gitHubRequests).toHaveLength(1)
  expect(apiCalls).toEqual([])
})

it.each<[string, () => void]>([
  ['the profile is refused', () => (userResponse = () => new Response(null, { status: 401 }))],
  ['the app may not read addresses', () => (emailsResponse = () => new Response(null, { status: 403 }))],
  ['the profile has no id', () => (userResponse = () => Response.json({ login: 'ada' }))],
  ['the addresses are not a list', () => (emailsResponse = () => Response.json({ message: 'x' }))],
])('reports a provider error when %s', async (_name, breakIt) => {
  breakIt()
  await expectError(await signIn(), 502, 'provider_error')
  expect(apiCalls).toEqual([])
})

const limited = (status: number, headers: Record<string, string>) => () => new Response(null, { status, headers })

it.each<[string, () => Response, string | null]>([
  ['429 with a wait time', limited(429, { 'retry-after': '30' }), '30'],
  ['429 alone', limited(429, {}), null],
  ['403 from a secondary limit', limited(403, { 'retry-after': '60' }), '60'],
  [
    '403 with no requests left',
    limited(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '2000000120' }),
    '120',
  ],
])('reports a rate limit: %s', async (_name, response, retryAfter) => {
  vi.useFakeTimers({ now: 2_000_000_000_000, toFake: ['Date'] })
  for (const breakIt of [() => (tokenResponse = response), () => (emailsResponse = response)]) {
    breakIt()
    const result = await signIn()
    expect(result.headers.get('retry-after')).toBe(retryAfter)
    await expectError(result, 429, 'provider_rate_limited')
  }
  expect(apiCalls).toEqual([])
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

it('never gives the browser or the log a secret or a token', async () => {
  const seen: string[] = []
  const keep = async (response: Response) => {
    const cookies = response.headers.get('set-cookie') ?? ''
    const decoded = Buffer.from(/=([^;]*)/.exec(cookies)?.[1] ?? '', 'base64url').toString()
    seen.push(JSON.stringify([...response.headers]), decoded, await response.text())
  }
  await keep((await start()).response)
  await keep(await signIn())
  const internalToken = apiCalls[0]!.headers.get('authorization')!.replace('Bearer ', '')
  emailsResponse = () => Response.json({ message: ACCESS_TOKEN }, { status: 500 })
  await keep(await signIn())
  tokenResponse = () => Response.json({ error: ACCESS_TOKEN, error_description: SECRET })
  await keep(await signIn())
  const log = JSON.stringify(vi.mocked(console.error).mock.calls)
  const signingKey = JSON.parse(process.env.AUTH_SIGNING_KEY!).d
  for (const secret of [SECRET, ACCESS_TOKEN, internalToken, signingKey]) {
    expect(seen.join('\n') + log).not.toContain(secret)
  }
})
