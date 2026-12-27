import { generateKeyPairSync } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { finishGitHubConnect, startGitHubConnect } from './githubConnect.ts'
import { sessionCookie } from './sessionCookie.ts'

vi.mock('server-only', () => ({}))

const WEB = 'https://adlc.example.com'
const SECRET = 'a-session-secret-of-32-characters'
const CONNECT = `${WEB}/api/auth/github/connect`
const SESSION = { sessionId: 's'.repeat(43), userId: '7f0c1f0e-3a63-4a39-9f0c-0b7f1c1c2a11' }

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
  apiResponse = () => Response.json({ githubAccountId: '1' })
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
  const response = await startGitHubConnect(
    new Request(`${CONNECT}/start${query}`, { headers: { cookie: await signedIn() } }),
  )
  const url = new URL(response.headers.get('location')!)
  return { url, cookie: response.headers.get('set-cookie')!.split(';')[0]!, state: url.searchParams.get('state')! }
}

async function callback(query: string, cookie: string, session = SESSION) {
  const response = await finishGitHubConnect(
    new Request(`${CONNECT}/callback?${query}`, { headers: { cookie: `${await signedIn(session)}; ${cookie}` } }),
  )
  return new URL(response.headers.get('location')!)
}

it('sends a signed-in person to GitHub with PKCE and the callback of this flow', async () => {
  const { url, cookie } = await start()

  expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize')
  expect(url.searchParams.get('redirect_uri')).toBe(`${CONNECT}/callback`)
  expect(url.searchParams.get('code_challenge_method')).toBe('S256')
  expect(cookie).toContain('adlc_github_connect=')
})

it('sends someone without a session to sign in first', async () => {
  const response = await startGitHubConnect(new Request(`${CONNECT}/start`))
  expect(new URL(response.headers.get('location')!).pathname).toBe('/login')
})

it('gives the code to the API as the signed-in person', async () => {
  const { cookie, state } = await start('?returnTo=/projects/ONE')

  const landed = await callback(`code=abc&state=${state}`, cookie)

  expect(landed.href).toBe(`${WEB}/projects/ONE?github=connected`)
  expect(apiCalls[0]!.url).toBe('http://api.internal:4000/api/v1/me/github-authorization')
  expect(apiCalls[0]!.headers.get('authorization')).toMatch(/^Bearer /)
  expect(apiCalls[0]!.body).toEqual({ code: 'abc', codeVerifier: expect.any(String) })
})

it('says what went wrong, without calling the API for a bad callback', async () => {
  const { cookie, state } = await start()

  expect((await callback('code=abc&state=other', cookie)).searchParams.get('github')).toBe('state_invalid')
  expect((await callback(`error=access_denied&state=${state}`, cookie)).searchParams.get('github')).toBe(
    'consent_denied',
  )
  expect((await callback(`code=abc&state=${state}`, 'none=1')).searchParams.get('github')).toBe('state_expired')
  expect(apiCalls).toEqual([])

  apiResponse = () => Response.json({ error: 'github_account_mismatch', message: 'No.' }, { status: 409 })
  const landed = await callback(`code=abc&state=${state}`, cookie)
  expect(landed.href).toBe(`${WEB}/account?github=github_account_mismatch`)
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
