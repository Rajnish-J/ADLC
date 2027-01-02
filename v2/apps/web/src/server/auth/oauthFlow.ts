// The part of sign-in that every provider shares: start and callback (ADR 0006, OAuth flow).
import 'server-only'
import {
  SIGN_IN_ERROR_DETAILS,
  SignInRequestSchema,
  type GitHubCode,
  type OAuthProvider,
  type SignInError,
  type SignInRequest,
} from '@adlc/contracts'
import { loadSigningKey, loadWebConfig, type OAuthClient } from '@adlc/core/env'
import { generateCodeVerifier, generateState } from 'arctic'
import { signInAtApi } from './apiClient.ts'
import { clearedFlowCookie, FLOW_SECONDS, flowCookie, readFlow } from './flowCookie.ts'
import { safeReturnPath } from './returnPath.ts'
import { sessionCookie, sessionHash } from './sessionCookie.ts'
import { SignInFailure } from './signInError.ts'
import { toLoginPage } from './signInRedirect.ts'
import { requestSession, type WebAuth } from './webAuth.ts'

export interface Provider {
  id: OAuthProvider
  /** As people write it, for the server log. */
  name: string
  authorizationUrl(client: OAuthClient, redirectUri: string, state: string, codeVerifier: string): URL
  /** What the API needs to know who the person is: what the provider says, verified, or a code only the API may trade. */
  prove(client: OAuthClient, redirectUri: string, code: string, codeVerifier: string): Promise<Proof>
}
export type Proof = SignInRequest | GitHubCode

interface Settings extends WebAuth {
  client: OAuthClient
  redirectUri: string
}

function readSettings({ id }: Provider): Settings {
  const config = loadWebConfig(process.env)
  const { authMode, apiUrl, webUrl, sessionSecret } = config
  const client = config[id]
  const signingKey = loadSigningKey(process.env)
  if (authMode !== 'oauth' || !client || !signingKey || !sessionSecret) throw new SignInFailure('not_configured')
  // Built from WEB_URL, never from the request, so a forged Host header cannot change it.
  const redirectUri = new URL(`/api/auth/${id}/callback`, webUrl).href
  return { apiUrl, webUrl, signingKey, sessionSecret, client, redirectUri }
}

/** GET /api/auth/<provider>/start?returnTo=/path */
export async function startSignIn(provider: Provider, request: Request): Promise<Response> {
  try {
    const { client, redirectUri, webUrl } = readSettings(provider)
    const state = generateState()
    const codeVerifier = generateCodeVerifier()
    const returnTo = safeReturnPath(new URL(request.url).searchParams.get('returnTo'))
    const flow = { provider: provider.id, state, codeVerifier, returnTo, startedAt: Date.now() }
    const url = provider.authorizationUrl(client, redirectUri, state, codeVerifier)
    return redirect(url, flowCookie(webUrl, flow))
  } catch (error) {
    return failure(provider, error, request, new URL(request.url).searchParams.get('returnTo'))
  }
}

/** GET /api/auth/<provider>/callback. Whatever happens, the flow cookie is cleared: a callback works once. */
export async function finishSignIn(provider: Provider, request: Request): Promise<Response> {
  const { webUrl } = loadWebConfig(process.env)
  const cookie = clearedFlowCookie(webUrl)
  try {
    const settings = readSettings(provider)
    const { code, codeVerifier, returnTo } = readCallback(provider, request, webUrl)
    const proof = await provider.prove(settings.client, settings.redirectUri, code, codeVerifier)
    const previous = await requestSession(settings, request.headers.get('cookie'))
    const previousSid = previous ? sessionHash(previous.sessionId) : undefined
    const { userId, sessionId } = await signInAtApi(settings, { ...proof, previousSid })
    const session = await sessionCookie(webUrl, settings.sessionSecret, { sessionId, userId })
    return redirect(new URL(returnTo, webUrl), cookie, session)
  } catch (error) {
    const returnTo = readFlow(webUrl, request.headers.get('cookie'))?.returnTo
    return failure(provider, error, request, returnTo, cookie)
  }
}

function readCallback(provider: Provider, request: Request, webUrl: string) {
  const params = new URL(request.url).searchParams
  const flow = readFlow(webUrl, request.headers.get('cookie'))
  // The browser drops the cookie when it expires, so a missing one most likely means the same.
  if (!flow || Date.now() - flow.startedAt > FLOW_SECONDS * 1000) throw new SignInFailure('state_expired')
  if (flow.provider !== provider.id || params.get('state') !== flow.state) throw new SignInFailure('state_invalid')
  const error = params.get('error')
  if (error === 'access_denied') throw new SignInFailure('consent_denied')
  const code = params.get('code')
  if (error || !code) throw new SignInFailure('provider_error', `${provider.name} returned no code`)
  return { code, codeVerifier: flow.codeVerifier, returnTo: safeReturnPath(flow.returnTo) }
}

interface Person {
  provider: OAuthProvider
  providerAccountId: unknown
  email: unknown
  hostedDomain: unknown
  /** The first one that can be used is taken. */
  displayNames: readonly unknown[]
  avatarUrl: unknown
}

/** What goes to the API, for a person whose email the provider has verified. */
export function toSignInRequest({ displayNames, avatarUrl, ...person }: Person): SignInRequest {
  const optional = SignInRequestSchema.shape
  const claims = SignInRequestSchema.safeParse({
    ...person,
    emailVerified: true,
    // A name or picture we cannot use must not stop anyone from signing in.
    displayName: displayNames.map((name) => optional.displayName.safeParse(name).data).find(Boolean) ?? null,
    avatarUrl: optional.avatarUrl.safeParse(avatarUrl).data ?? null,
  })
  if (!claims.success) throw new SignInFailure('provider_error', 'unexpected account details')
  return claims.data
}

function headers(...cookies: (string | undefined)[]): Headers {
  const result = new Headers({ 'cache-control': 'no-store' })
  for (const cookie of cookies) if (cookie) result.append('set-cookie', cookie)
  return result
}

function redirect(url: URL, ...cookies: string[]): Response {
  const result = headers(...cookies)
  result.set('location', url.href)
  return new Response(null, { status: 302, headers: result })
}

function failure(
  provider: Provider,
  error: unknown,
  request: Request,
  returnTo: string | null | undefined,
  cookie?: string,
): Response {
  const known = error instanceof SignInFailure ? error : new SignInFailure('sign_in_failed', 'unexpected error')
  if (known.detail) console.error(`${provider.name} sign-in failed: ${known.code} (${known.detail})`)
  const { status, message } = SIGN_IN_ERROR_DETAILS[known.code]
  const body: SignInError = { error: known.code, message }
  const result = headers(cookie)
  if (known.retryAfterSeconds !== undefined) result.set('retry-after', String(known.retryAfterSeconds))
  return toLoginPage(request, known.code, returnTo, result) ?? Response.json(body, { status, headers: result })
}
