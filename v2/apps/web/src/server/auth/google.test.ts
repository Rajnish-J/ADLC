import { createHash, generateKeyPairSync } from 'node:crypto'
import { decodeJwt, decodeProtectedHeader, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { finishGoogleSignIn, startGoogleSignIn } from './google.ts'

vi.mock('server-only', () => ({}))

const WEB = 'https://adlc.example.com'
const SECRET = 'google-client-secret'
const ACCESS_TOKEN = 'google-access-token'
const USER = { userId: '7f0c1f0e-3a63-4a39-9f0c-0b7f1c1c2a11', outcome: 'created', sessionId: 's'.repeat(43) }
const PERSON = {
  sub: '1234567890',
  email: 'Ada@example.com',
  email_verified: true,
  hd: 'example.com',
  name: 'Ada',
  picture: 'https://images.example.com/ada.png',
}

type Keys = Awaited<ReturnType<typeof generateKeyPair>>
let googleKeys: Keys
let otherKeys: Keys
let idToken: string
let tokenResponse: () => Response
let apiResponse: () => Response
let apiCalls: { headers: Headers; body: unknown }[]
let tokenRequest: URLSearchParams

beforeAll(async () => {
  googleKeys = await generateKeyPair('RS256', { extractable: true })
  otherKeys = await generateKeyPair('RS256')
})

interface TokenChanges {
  claims?: Record<string, unknown>
  issuer?: string
  audience?: string
  expires?: number
  key?: Keys['privateKey']
}

function signIdToken({ claims, issuer, audience, expires = 3600, key }: TokenChanges = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT({ ...PERSON, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'google-1' })
    .setIssuer(issuer ?? 'https://accounts.google.com')
    .setAudience(audience ?? 'client-id')
    .setIssuedAt(now - 10)
    .setExpirationTime(now + expires)
    .sign(key ?? googleKeys.privateKey)
}

beforeEach(async () => {
  const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
  vi.stubEnv('AUTH_MODE', 'oauth')
  vi.stubEnv('AUTH_SESSION_SECRET', 'a-session-secret-of-32-characters')
  vi.stubEnv('WEB_URL', WEB)
  vi.stubEnv('API_URL', 'http://api.internal:4000')
  vi.stubEnv('GOOGLE_CLIENT_ID', 'client-id')
  vi.stubEnv('GOOGLE_CLIENT_SECRET', SECRET)
  vi.stubEnv('AUTH_SIGNING_KEY', JSON.stringify({ kty: 'OKP', crv: 'Ed25519', kid: 'web-1', x, d }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  idToken = await signIdToken()
  tokenResponse = () => Response.json({ access_token: ACCESS_TOKEN, id_token: idToken, token_type: 'Bearer' })
  apiResponse = () => Response.json(USER)
  apiCalls = []
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.url === 'https://oauth2.googleapis.com/token') {
      tokenRequest = new URLSearchParams(await request.text())
      return tokenResponse()
    }
    if (request.url === 'https://www.googleapis.com/oauth2/v3/certs') {
      return Response.json({ keys: [{ ...(await exportJWK(googleKeys.publicKey)), kid: 'google-1', alg: 'RS256' }] })
    }
    if (request.url === 'http://api.internal:4000/internal/auth/sign-in') {
      apiCalls.push({ headers: request.headers, body: await request.json() })
      return apiResponse()
    }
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
  const response = await startGoogleSignIn(new Request(`${WEB}/api/auth/google/start${query}`))
  const cookie = response.headers.get('set-cookie') ?? ''
  const url = new URL(response.headers.get('location') ?? 'about:blank')
  return { response, cookie, url, state: url.searchParams.get('state') ?? '' }
}

function callback(cookie: string, params: Record<string, string>): Promise<Response> {
  const url = `${WEB}/api/auth/google/callback?${new URLSearchParams(params)}`
  return finishGoogleSignIn(new Request(url, { headers: { cookie: `other=1; ${cookie.split(';')[0]}` } }))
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

it('starts with state, PKCE and a protected cookie', async () => {
  const { response, cookie, url, state } = await start()
  expect(response.status).toBe(302)
  expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    response_type: 'code',
    client_id: 'client-id',
    redirect_uri: `${WEB}/api/auth/google/callback`,
    scope: 'openid email profile',
    code_challenge_method: 'S256',
  })
  expect(url.searchParams.get('code_challenge')).toHaveLength(43)
  expect(state.length).toBeGreaterThan(30)
  expect(cookie).toMatch(/^__Host-adlc_oauth=[\w-]+; Path=\/; Max-Age=600; HttpOnly; SameSite=Lax; Secure$/)
  expect((await start()).state).not.toBe(state)
})

it('drops the cookie prefix only for local http outside production', async () => {
  vi.stubEnv('WEB_URL', 'http://localhost:3000')
  expect((await start()).cookie).toMatch(/^adlc_oauth=[^;]+; Path=\/; Max-Age=600; HttpOnly; SameSite=Lax$/)
  vi.stubEnv('NODE_ENV', 'production')
  expect((await start()).cookie).toMatch(/^__Host-adlc_oauth=.*; Secure$/)
})

it('signs in: exchanges the code, sends verified claims to the API and returns to the path', async () => {
  const response = await signIn('?returnTo=/projects/1?tab=runs')
  expect(response.status).toBe(302)
  expect(response.headers.get('location')).toBe(`${WEB}/projects/1?tab=runs`)
  expect(response.headers.get('set-cookie')).toMatch(/Max-Age=0/)
  expect(tokenRequest.get('code')).toBe('the-code')
  expect(tokenRequest.get('code_verifier')).toBeTruthy()

  expect(apiCalls).toHaveLength(1)
  expect(apiCalls[0]!.body).toEqual({
    provider: 'google',
    providerAccountId: PERSON.sub,
    email: PERSON.email,
    emailVerified: true,
    hostedDomain: 'example.com',
    displayName: 'Ada',
    avatarUrl: PERSON.picture,
  })
  const token = apiCalls[0]!.headers.get('authorization')!.replace('Bearer ', '')
  expect(decodeProtectedHeader(token)).toEqual({ alg: 'EdDSA', typ: 'adlc+jwt', kid: 'web-1' })
  const { iss, aud, iat, exp } = decodeJwt(token)
  expect({ iss, aud, lifetime: exp! - iat! }).toEqual({ iss: WEB, aud: 'adlc-api-auth', lifetime: 60 })
})

it('signs in a person whose name and picture cannot be used', async () => {
  idToken = await signIdToken({ claims: { name: '', picture: 'data:text/html,x', hd: undefined } })
  expect((await signIn()).status).toBe(302)
  expect(apiCalls[0]!.body).toMatchObject({ displayName: null, avatarUrl: null, hostedDomain: null })
})

it.each(['https://evil.example', '//evil.example', '/\\evil.example', '/\t/evil.example', 'projects', ''])(
  'returns to / instead of %j',
  async (path) => {
    const response = await signIn(`?${new URLSearchParams({ returnTo: path })}`)
    expect(response.headers.get('location')).toBe(`${WEB}/`)
  },
)

it('reports denied consent', async () => {
  const { cookie, state } = await start()
  await expectError(await callback(cookie, { state, error: 'access_denied' }), 403, 'consent_denied')
})

it('refuses a wrong or missing state, even with an error from the provider', async () => {
  const { cookie } = await start()
  await expectError(await callback(cookie, { state: 'forged', code: 'c' }), 400, 'state_invalid')
  await expectError(await callback(cookie, { error: 'access_denied' }), 400, 'state_invalid')
})

it('refuses an expired, missing or unreadable flow', async () => {
  const { cookie, state } = await start()
  await expectError(await callback('', { state, code: 'c' }), 400, 'state_expired')
  await expectError(await callback('__Host-adlc_oauth=bm9wZQ', { state, code: 'c' }), 400, 'state_expired')
  vi.useFakeTimers({ now: Date.now() + 601_000, toFake: ['Date'] })
  await expectError(await callback(cookie, { state, code: 'c' }), 400, 'state_expired')
  expect(apiCalls).toEqual([])
})

it.each<[string, () => TokenChanges]>([
  ['another issuer', () => ({ issuer: 'https://evil.example' })],
  ['another audience', () => ({ audience: 'other-client' })],
  ['an expired token', () => ({ expires: -5 })],
  ['another signing key', () => ({ key: otherKeys.privateKey })],
  ['no email', () => ({ claims: { email: undefined } })],
])('refuses an ID token with %s', async (_name, changes) => {
  idToken = await signIdToken(changes())
  await expectError(await signIn(), 502, 'provider_error')
  expect(apiCalls).toEqual([])
})

it.each([false, 'true', undefined])('refuses an email with email_verified %j', async (email_verified) => {
  idToken = await signIdToken({ claims: { email_verified } })
  await expectError(await signIn(), 403, 'email_unverified')
  expect(apiCalls).toEqual([])
})

it('reports a failed code exchange', async () => {
  tokenResponse = () => Response.json({ error: 'invalid_grant' }, { status: 400 })
  await expectError(await signIn(), 502, 'provider_error')
})

it('passes on a refusal from the API, and hides any other failure', async () => {
  apiResponse = () => Response.json({ error: 'account_exists', message: 'x' }, { status: 409 })
  await expectError(await signIn(), 409, 'account_exists')
  for (const response of [
    () => Response.json({ error: 'unauthorized', message: 'x' }, { status: 401 }),
    () => new Response('not json'),
    () => Response.error(),
  ]) {
    apiResponse = response
    await expectError(await signIn(), 502, 'sign_in_failed')
  }
})

it.each([
  ['AUTH_MODE', 'dev'],
  ['GOOGLE_CLIENT_ID', ''],
  ['AUTH_SIGNING_KEY', ''],
])('is not available with %s=%j', async (name, value) => {
  vi.stubEnv(name, value)
  // Dev mode only starts on a local address.
  if (name === 'AUTH_MODE') vi.stubEnv('WEB_URL', 'http://localhost:3000')
  if (name === 'GOOGLE_CLIENT_ID') vi.stubEnv('GOOGLE_CLIENT_SECRET', '')
  const { response } = await start()
  expect(response.status).toBe(503)
  expect(await response.json()).toMatchObject({ error: 'not_configured' })
  const finished = await callback('', { state: 's', code: 'c' })
  if (name !== 'AUTH_MODE') return expectError(finished, 503, 'not_configured')
  // On a local address the cookie has no __Host- prefix.
  expect(finished.status).toBe(503)
  expect(await finished.json()).toEqual({ error: 'not_configured', message: expect.any(String) })
  expect(finished.headers.get('set-cookie')).toMatch(/^adlc_oauth=; Path=\/; Max-Age=0;/)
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
  apiResponse = () => new Response(null, { status: 500 })
  await keep(await signIn())
  tokenResponse = () => Response.json({ error: ACCESS_TOKEN, error_description: SECRET }, { status: 400 })
  await keep(await signIn())
  const log = JSON.stringify(vi.mocked(console.error).mock.calls)
  const signingKey = JSON.parse(process.env.AUTH_SIGNING_KEY!).d
  for (const secret of [SECRET, ACCESS_TOKEN, idToken, internalToken, signingKey]) {
    expect(seen.join('\n') + log).not.toContain(secret)
  }
})

it('starts a session in an encrypted cookie, and replaces the one the browser had', async () => {
  const first = await signIn()
  const issued = first.headers.getSetCookie().find((value) => value.startsWith('__Host-adlc_session='))!
  expect(issued).toMatch(/; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure$/)
  expect(issued).not.toContain(USER.sessionId)
  expect(apiCalls[0]!.body).not.toHaveProperty('previousSid')

  const { cookie, state } = await start()
  const both = `${cookie.split(';')[0]}; ${issued.split(';')[0]}`
  const url = `${WEB}/api/auth/google/callback?${new URLSearchParams({ state, code: 'the-code' })}`
  await finishGoogleSignIn(new Request(url, { headers: { cookie: both } }))
  expect(apiCalls[1]!.body).toHaveProperty('previousSid', createHash('sha256').update(USER.sessionId).digest('hex'))
})
