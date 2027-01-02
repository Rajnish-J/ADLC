import { generateKeyPairSync } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finishGitHubLink, startGitHubLink, startGoogleLink, unlink } from './linkAccount.ts'
import { readSession, sessionCookie, sessionHash } from './sessionCookie.ts'

vi.mock('server-only', () => ({}))

const WEB = 'https://adlc.example.com'
const SECRET = 'a-session-secret-of-32-characters'
const CONNECT = `${WEB}/api/auth/github/connect`
const SESSION = { sessionId: 's'.repeat(43), userId: '7f0c1f0e-3a63-4a39-9f0c-0b7f1c1c2a11' }

const RENEWED = 'r'.repeat(43)

let apiResponse: () => Response
let apiCalls: { url: string; headers: Headers; body: unknown }[]

beforeEach(() => {
  const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
  vi.stubEnv('AUTH_MODE', 'oauth')
  vi.stubEnv('AUTH_SESSION_SECRET', SECRET)
  vi.stubEnv('WEB_URL', WEB)
  vi.stubEnv('API_URL', 'http://api.internal:4000')
  vi.stubEnv('GITHUB_CLIENT_ID', 'client-id')
  vi.stubEnv('GITHUB_CLIENT_SECRET', 'client-secret')
  vi.stubEnv('AUTH_SIGNING_KEY', JSON.stringify({ kty: 'OKP', crv: 'Ed25519', kid: 'web-1', x, d }))
  apiResponse = () => Response.json({ outcome: 'linked', sessionId: RENEWED, connectProblem: null })
  apiCalls = []
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    apiCalls.push({ url: request.url, headers: request.headers, body: await request.json() })
    return apiResponse()
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const signedIn = async (session = SESSION) => (await sessionCookie(WEB, SECRET, session)).split(';')[0]!

async function start(query = '') {
  const response = await startGitHubLink(
    new Request(`${CONNECT}/start${query}`, { headers: { cookie: await signedIn() } }),
  )
  const url = new URL(response.headers.get('location')!)
  return { url, cookie: response.headers.get('set-cookie')!.split(';')[0]!, state: url.searchParams.get('state')! }
}

async function callback(query: string, cookie: string, session = SESSION) {
  const response = await answerTo(query, cookie, session)
  return new URL(response.headers.get('location')!)
}

async function answerTo(query: string, cookie: string, session = SESSION) {
  return finishGitHubLink(
    new Request(`${CONNECT}/callback?${query}`, { headers: { cookie: `${await signedIn(session)}; ${cookie}` } }),
  )
}

it('sends a signed-in person to GitHub with PKCE and the callback of this flow', async () => {
  const { url, cookie } = await start()

  expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize')
  expect(url.searchParams.get('redirect_uri')).toBe(`${CONNECT}/callback`)
  expect(url.searchParams.get('code_challenge_method')).toBe('S256')
  expect(cookie).toContain('adlc_link=')
})

it('sends someone without a session to sign in first', async () => {
  const response = await startGitHubLink(new Request(`${CONNECT}/start`))
  const login = new URL(response.headers.get('location')!)
  expect([login.pathname, login.searchParams.get('reason')]).toEqual(['/login', 'link'])
  expect(login.searchParams.get('returnTo')).toBe('/api/auth/github/connect/start?returnTo=%2Faccount')
})

it('gives the code to the API for the signed-in person, and renews the cookie', async () => {
  const { cookie, state } = await start('?returnTo=/projects/ONE')

  const response = await answerTo(`code=abc&state=${state}`, cookie)

  expect(response.headers.get('location')).toBe(`${WEB}/projects/ONE?github=connected`)
  expect(apiCalls[0]!.url).toBe('http://api.internal:4000/internal/auth/link')
  expect(apiCalls[0]!.headers.get('authorization')).toMatch(/^Bearer /)
  expect(apiCalls[0]!.body).toEqual({
    sid: sessionHash(SESSION.sessionId),
    userId: SESSION.userId,
    proof: { provider: 'github', code: 'abc', codeVerifier: expect.any(String) },
  })
  const [cleared, renewed] = response.headers.getSetCookie()
  expect(cleared).toMatch(/^__Host-adlc_link=; Path=\/; Max-Age=0;/)
  expect(await readSession(WEB, SECRET, renewed!.split(';')[0]!)).toEqual({ ...SESSION, sessionId: RENEWED })
})

it('keeps the cookie when the account was linked already', async () => {
  const { cookie, state } = await start()
  apiResponse = () => Response.json({ outcome: 'known', sessionId: null, connectProblem: null })
  expect((await answerTo(`code=abc&state=${state}`, cookie)).headers.getSetCookie()).toHaveLength(1)
})

it('renews the cookie, and says so, when GitHub is linked but cannot be used for commits', async () => {
  const { cookie, state } = await start()
  apiResponse = () =>
    Response.json({ outcome: 'linked', sessionId: RENEWED, connectProblem: 'repo_vault_not_configured' })
  const response = await answerTo(`code=abc&state=${state}`, cookie)
  expect(response.headers.get('location')).toBe(`${WEB}/account?github=repo_vault_not_configured`)
  expect(response.headers.getSetCookie()).toHaveLength(2)
})

it.each(['recent_sign_in_required', 'session_ended'])('signs in again first after %s', async (error) => {
  const { cookie, state } = await start('?returnTo=/projects/ONE')
  apiResponse = () => Response.json({ error, message: 'No.' }, { status: 403 })
  const landed = await callback(`code=abc&state=${state}`, cookie)
  expect(landed.pathname).toBe('/login')
  expect(landed.searchParams.get('returnTo')).toBe('/api/auth/github/connect/start?returnTo=%2Fprojects%2FONE')
})

it('says what went wrong, without calling the API for a bad callback', async () => {
  const { cookie, state } = await start()

  expect((await callback('code=abc&state=other', cookie)).searchParams.get('github')).toBe('state_invalid')
  expect((await callback(`error=access_denied&state=${state}`, cookie)).searchParams.get('github')).toBe(
    'consent_denied',
  )
  expect((await callback(`code=abc&state=${state}`, 'none=1')).searchParams.get('github')).toBe('state_expired')
  expect(apiCalls).toEqual([])

  apiResponse = () => Response.json({ error: 'account_in_use', message: 'No.' }, { status: 409 })
  const landed = await callback(`code=abc&state=${state}`, cookie)
  expect(landed.href).toBe(`${WEB}/account?github=account_in_use`)
})

it('is finished only by the session that started it', async () => {
  const { cookie, state } = await start()
  const others = [
    { sessionId: 'o'.repeat(43), userId: '0b6f3c1e-5d0a-4f4e-9a52-2f7c7f0e8a11' },
    // The same person, signed in again.
    { ...SESSION, sessionId: 'n'.repeat(43) },
  ]
  for (const other of others) {
    const landed = await callback(`code=abc&state=${state}`, cookie, other)
    expect(landed.searchParams.get('github')).toBe('state_invalid')
  }
  expect(apiCalls).toEqual([])
})

it('never returns to another site', async () => {
  const { cookie, state } = await start('?returnTo=https://evil.example.com')
  expect((await callback(`code=abc&state=${state}`, cookie)).origin).toBe(WEB)
})

it('does not finish a flow of the other provider', async () => {
  vi.stubEnv('GOOGLE_CLIENT_ID', 'google-id')
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'google-secret')
  const response = await startGoogleLink(
    new Request(`${WEB}/api/auth/google/connect/start`, { headers: { cookie: await signedIn() } }),
  )
  const url = new URL(response.headers.get('location')!)
  expect(url.searchParams.get('redirect_uri')).toBe(`${WEB}/api/auth/google/connect/callback`)
  const cookie = response.headers.get('set-cookie')!.split(';')[0]!
  const landed = await callback(`code=abc&state=${url.searchParams.get('state')}`, cookie)
  expect(landed.searchParams.get('github')).toBe('state_invalid')
  expect(apiCalls).toEqual([])
})

describe('unlinking', () => {
  const remove = async (body: unknown, cookie?: string) =>
    unlink(
      new Request(`${WEB}/api/auth/unlink`, {
        method: 'POST',
        headers: { cookie: cookie ?? (await signedIn()) },
        body: JSON.stringify(body),
      }),
    )

  it('asks the API, and renews the cookie', async () => {
    apiResponse = () => Response.json({ sessionId: RENEWED })
    const response = await remove({ provider: 'github' })
    expect(response.status).toBe(204)
    expect(apiCalls[0]).toMatchObject({
      url: 'http://api.internal:4000/internal/auth/unlink',
      body: { sid: sessionHash(SESSION.sessionId), userId: SESSION.userId, provider: 'github' },
    })
    const cookie = response.headers.get('set-cookie')!.split(';')[0]!
    expect(await readSession(WEB, SECRET, cookie)).toEqual({ ...SESSION, sessionId: RENEWED })
  })

  it('passes on a refusal, and never what it does not know', async () => {
    apiResponse = () => Response.json({ error: 'last_account', message: 'x' }, { status: 409 })
    const refused = await remove({ provider: 'github' })
    expect([refused.status, (await refused.json()).error]).toEqual([409, 'last_account'])
    apiResponse = () => Response.json({ error: 'other', message: SECRET }, { status: 500 })
    const failed = await remove({ provider: 'github' })
    expect(failed.status).toBe(502)
    expect(await failed.text()).not.toContain(SECRET)
  })

  it('needs a session and a known provider', async () => {
    expect((await remove({ provider: 'github' }, 'none=1')).status).toBe(401)
    expect((await remove({ provider: 'gitlab' })).status).toBe(404)
    expect(apiCalls).toEqual([])
  })
})
