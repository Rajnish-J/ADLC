import type { GitHubCode } from '@adlc/contracts'
import { beforeEach, expect, it } from 'vitest'
import type { Db } from '../db/client.js'
import { GitHubClient } from '../repos/github.js'
import { readGitHubAccount } from './github.js'

const WEB = 'https://adlc.example.com'
const SECRET = 'github-client-secret'
const ACCESS_TOKEN = 'ghu_access-token'
const NOW = 2_000_000_000_000
const CODE: GitHubCode = { provider: 'github', code: 'the-code', codeVerifier: 'v'.repeat(43) }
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
const TOKENS = {
  access_token: ACCESS_TOKEN,
  expires_in: 28_800,
  refresh_token: 'ghr_refresh',
  refresh_token_expires_in: 15_000_000,
}

let tokenResponse: () => Response
let userResponse: () => Response
let emailsResponse: () => Response
let requests: Request[]

beforeEach(() => {
  tokenResponse = () => Response.json(TOKENS)
  userResponse = () => Response.json(PROFILE)
  emailsResponse = () => Response.json(EMAILS)
  requests = []
})

const fakeGitHub: typeof fetch = async (input, init) => {
  const request = new Request(input, init)
  requests.push(request)
  if (request.url === 'https://github.com/login/oauth/access_token') return tokenResponse()
  if (request.url === 'https://api.github.com/user') return userResponse()
  if (request.url === 'https://api.github.com/user/emails?per_page=100') return emailsResponse()
  throw new Error(`Unexpected request to ${request.url}`)
}

const userAuth = { client: { clientId: 'client-id', clientSecret: SECRET }, redirectUri: `${WEB}/other` }
const read = (withApp = true) =>
  readGitHubAccount(
    {
      issuer: WEB,
      github: {
        db: {} as Db,
        github: new GitHubClient({ fetch: fakeGitHub, now: () => NOW }),
        cipher: null,
        userAuth: withApp ? userAuth : null,
      },
    },
    CODE,
  )
const failure = () =>
  read().then(
    () => Promise.reject(new Error('It worked.')),
    (error: { code: string; detail: string; retryAfterSeconds: number | null }) => error,
  )

it('trades the code with PKCE and the callback of the sign-in, and says who it is', async () => {
  expect(await read()).toEqual({
    claims: {
      provider: 'github',
      providerAccountId: '583231',
      email: 'Ada@example.com',
      emailVerified: true,
      hostedDomain: null,
      displayName: 'Ada Lovelace',
      avatarUrl: PROFILE.avatar_url,
    },
    login: 'ada',
    grant: {
      accessToken: ACCESS_TOKEN,
      expiresAt: NOW + 28_800_000,
      refreshToken: 'ghr_refresh',
      refreshExpiresAt: new Date(NOW + 15_000_000_000),
    },
  })
  expect(Object.fromEntries(new URLSearchParams(await requests[0]!.text()))).toEqual({
    client_id: 'client-id',
    client_secret: SECRET,
    code: 'the-code',
    redirect_uri: `${WEB}/api/auth/github/callback`,
    code_verifier: CODE.codeVerifier,
  })
  for (const request of requests.slice(1)) {
    expect(request.headers.get('authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
    expect(request.headers.get('user-agent')).toBe('adlc-platform')
  }
})

it('signs in without a grant when the tokens of the app do not expire', async () => {
  tokenResponse = () => Response.json({ access_token: ACCESS_TOKEN, token_type: 'bearer', scope: '' })
  expect(await read()).toMatchObject({ claims: { providerAccountId: '583231' }, grant: null })
})

it('takes the primary verified address, not the public one on the profile', async () => {
  userResponse = () => Response.json({ ...PROFILE, email: 'public@example.net' })
  expect((await read()).claims.email).toBe('Ada@example.com')
})

it('uses the login when there is no name, and drops an unusable picture', async () => {
  userResponse = () => Response.json({ ...PROFILE, name: null, avatar_url: 'data:text/html,x' })
  expect((await read()).claims).toMatchObject({ displayName: 'ada', avatarUrl: null })
})

it.each([
  ['no address', []],
  ['an unverified primary address', [{ email: 'a@example.com', primary: true, verified: false }]],
  ['only a verified secondary address', [{ email: 'a@example.com', primary: false, verified: true }]],
])('refuses an account with %s', async (_name, emails) => {
  emailsResponse = () => Response.json(emails)
  expect((await failure()).code).toBe('email_unverified')
})

it.each<[string, () => Response]>([
  ['an error in a 200 answer', () => Response.json({ error: 'bad_verification_code' })],
  ['an error status', () => Response.json({ error: 'x' }, { status: 401 })],
  ['a body that is not JSON', () => new Response('<html>')],
  ['no token', () => Response.json({ token_type: 'bearer' })],
  ['no answer', () => Promise.reject(new Error('reset')) as never],
])('reports a code exchange with %s', async (_name, response) => {
  tokenResponse = response
  expect((await failure()).code).toBe('provider_error')
  expect(requests).toHaveLength(1)
})

it.each<[string, () => void]>([
  ['the profile is refused', () => (userResponse = () => new Response(null, { status: 401 }))],
  ['the app may not read addresses', () => (emailsResponse = () => new Response(null, { status: 403 }))],
  ['the profile has no id', () => (userResponse = () => Response.json({ login: 'ada' }))],
  ['the addresses are not a list', () => (emailsResponse = () => Response.json({ message: 'x' }))],
  ['the address is not one', () => (emailsResponse = () => Response.json([{ ...EMAILS[1], email: 'x' }]))],
])('reports a provider error when %s', async (_name, breakIt) => {
  breakIt()
  expect((await failure()).code).toBe('provider_error')
})

const limited = (status: number, headers: Record<string, string>) => () => new Response(null, { status, headers })

it.each<[string, () => Response, number | null]>([
  ['429 with a wait time', limited(429, { 'retry-after': '30' }), 30],
  ['429 alone', limited(429, {}), null],
  ['403 from a secondary limit', limited(403, { 'retry-after': '60' }), 60],
  ['403 with no requests left', limited(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '2000000120' }), 120],
])('reports a rate limit: %s', async (_name, response, retryAfterSeconds) => {
  for (const breakIt of [() => (tokenResponse = response), () => (emailsResponse = response)]) {
    breakIt()
    expect(await failure()).toMatchObject({ code: 'provider_rate_limited', retryAfterSeconds })
  }
})

it('takes the last answer before a rate limit', async () => {
  userResponse = () => Response.json(PROFILE, { headers: { 'x-ratelimit-remaining': '0' } })
  expect((await read()).login).toBe('ada')
})

it('is not available without the client of the app', async () => {
  await expect(read(false)).rejects.toMatchObject({ code: 'not_configured' })
  expect(requests).toEqual([])
})

it('never has a secret or anything of GitHub in an error', async () => {
  const errors: unknown[] = []
  tokenResponse = () => Response.json({ error: ACCESS_TOKEN, error_description: SECRET })
  errors.push(await failure())
  tokenResponse = () => Response.json(TOKENS)
  emailsResponse = () => Response.json({ message: ACCESS_TOKEN }, { status: 500 })
  errors.push(await failure())
  const seen = errors.map((error) => `${String(error)} ${JSON.stringify(error)}`).join()
  for (const secret of [SECRET, ACCESS_TOKEN, 'ghr_refresh']) expect(seen).not.toContain(secret)
})
