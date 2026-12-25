// GitHub sign-in with a GitHub App's user authorization (ADR 0009). The app's permissions decide what the token can
// read, so no scope is asked for.
import 'server-only'
import type { SignInRequest } from '@adlc/contracts'
import type { OAuthClient } from '@adlc/core/env'
import { CodeChallengeMethod, OAuth2Client } from 'arctic'
import { z } from 'zod'
import { finishSignIn, startSignIn, toSignInRequest, type Provider } from './oauthFlow.ts'
import { SignInFailure } from './signInError.ts'

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize'
const TOKEN_URL = 'https://github.com/login/oauth/access_token'
const API_URL = 'https://api.github.com'
const API_VERSION = '2022-11-28'
const USER_AGENT = 'adlc'
const TIMEOUT_MS = 10_000

const TokenSchema = z.object({ access_token: z.string().min(1) })
const UserSchema = z.object({
  id: z.number().int().positive(),
  login: z.string(),
  name: z.string().nullish(),
  avatar_url: z.string().nullish(),
})
const EmailsSchema = z.array(z.object({ email: z.string(), primary: z.boolean(), verified: z.boolean() }))

/** Set when GitHub refused the request because of a rate limit, primary or secondary. */
function rateLimit({ status, headers }: Response): { retryAfterSeconds?: number } | null {
  const retryAfter = headers.get('retry-after')
  const exhausted = headers.get('x-ratelimit-remaining') === '0'
  if (status !== 429 && !(status === 403 && (exhausted || retryAfter !== null))) return null
  if (retryAfter !== null && /^\d+$/.test(retryAfter)) return { retryAfterSeconds: Number(retryAfter) }
  const reset = Number(headers.get('x-ratelimit-reset'))
  if (!exhausted || !reset) return {}
  return { retryAfterSeconds: Math.max(0, Math.ceil(reset - Date.now() / 1000)) }
}

/**
 * One request to GitHub, checked against the shape we expect. What GitHub sends is never put in an error, because it
 * can hold the token.
 */
async function ask<T>(what: string, schema: z.ZodType<T>, url: string, init: RequestInit): Promise<T> {
  let response: Response
  let body: unknown
  try {
    response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })
    body = response.ok ? await response.json() : null
  } catch {
    throw new SignInFailure('provider_error', `${what}: no usable answer`)
  }
  const limit = rateLimit(response)
  if (limit) throw new SignInFailure('provider_rate_limited', `${what}: ${response.status}`, limit.retryAfterSeconds)
  const result = schema.safeParse(body)
  if (!response.ok || !result.success) throw new SignInFailure('provider_error', `${what}: ${response.status}`)
  return result.data
}

/**
 * Trades the code for a user access token. Not arctic's exchange, which drops the headers that tell a rate limit
 * apart. GitHub answers 200 with an `error` field for a bad code, so only the token's presence counts.
 */
async function exchangeCode(
  { clientId, clientSecret }: OAuthClient,
  redirectUri: string,
  code: string,
  codeVerifier: string,
): Promise<string> {
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  })
  const headers = { accept: 'application/json', 'user-agent': USER_AGENT }
  const token = await ask('token exchange', TokenSchema, TOKEN_URL, { method: 'POST', headers, body })
  return token.access_token
}

function read<T>(path: string, schema: z.ZodType<T>, accessToken: string): Promise<T> {
  const headers = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${accessToken}`,
    'user-agent': USER_AGENT,
    'x-github-api-version': API_VERSION,
  }
  return ask(`GET ${path}`, schema, `${API_URL}${path}`, { headers })
}

const github: Provider = {
  id: 'github',
  name: 'GitHub',
  authorizationUrl: ({ clientId, clientSecret }, redirectUri, state, codeVerifier) =>
    new OAuth2Client(clientId, clientSecret, redirectUri).createAuthorizationURLWithPKCE(
      AUTHORIZE_URL,
      state,
      CodeChallengeMethod.S256,
      codeVerifier,
      [],
    ),
  async verify(oauth, redirectUri, code, codeVerifier): Promise<SignInRequest> {
    // The token is used for these two reads and then dropped.
    const accessToken = await exchangeCode(oauth, redirectUri, code, codeVerifier)
    const [user, emails] = await Promise.all([
      read('/user', UserSchema, accessToken),
      // The profile's own email can be private or unverified, so it is never used.
      read('/user/emails?per_page=100', EmailsSchema, accessToken),
    ])
    const primary = emails.find((entry) => entry.primary && entry.verified)
    if (!primary) throw new SignInFailure('email_unverified')
    return toSignInRequest({
      provider: 'github',
      // The login can be renamed and then taken by someone else. The id never changes.
      providerAccountId: String(user.id),
      email: primary.email,
      hostedDomain: null,
      displayNames: [user.name, user.login],
      avatarUrl: user.avatar_url,
    })
  },
}

/** The same app and PKCE as sign-in; only the callback differs. */
export const gitHubAuthorizationUrl = github.authorizationUrl

/** GET /api/auth/github/start?returnTo=/path */
export const startGitHubSignIn = (request: Request): Promise<Response> => startSignIn(github, request)

/** GET /api/auth/github/callback */
export const finishGitHubSignIn = (request: Request): Promise<Response> => finishSignIn(github, request)
