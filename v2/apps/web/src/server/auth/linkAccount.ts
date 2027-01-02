// Linking a Google or GitHub account to the person who is signed in (ADR 0006). For GitHub this also lets the platform
// commit as them (ADR 0009). Only the session that started it can finish it, and it goes on under a new id.
import 'server-only'
import { LINK_ERROR_DETAILS, UnlinkInputSchema, type LinkErrorCode } from '@adlc/contracts'
import { loadWebConfig } from '@adlc/core/env'
import { generateCodeVerifier, generateState } from 'arctic'
import { LinkFailure, linkAtApi, unlinkAtApi } from './apiClient.ts'
import { clearedFlowCookie, FLOW_SECONDS, flowCookie, LINK_COOKIE, readFlow } from './flowCookie.ts'
import { github } from './github.ts'
import { google } from './google.ts'
import type { Provider } from './oauthFlow.ts'
import { safeReturnPath } from './returnPath.ts'
import { sessionCookie, sessionHash } from './sessionCookie.ts'
import { SignInFailure } from './signInError.ts'
import { readWebAuth, requestSession } from './webAuth.ts'

const DEFAULT_RETURN = '/account'

/** Null when the provider or sessions are not configured. Unlike a sign-in, this works in dev mode too. */
function readSettings({ id }: Provider) {
  const config = loadWebConfig(process.env)
  const auth = readWebAuth()
  const client = config[id]
  const { webUrl } = config
  return client && auth
    ? { auth, client, webUrl, redirectUri: new URL(`/api/auth/${id}/connect/callback`, webUrl).href }
    : null
}

function redirect(url: URL, ...cookies: string[]): Response {
  const headers = new Headers({ 'cache-control': 'no-store', location: url.href })
  for (const cookie of cookies) headers.append('set-cookie', cookie)
  return new Response(null, { status: 302, headers })
}

const answer = (code: LinkErrorCode) =>
  Response.json(
    { error: code, message: LINK_ERROR_DETAILS[code].message },
    { status: LINK_ERROR_DETAILS[code].status, headers: { 'cache-control': 'no-store' } },
  )

/** Someone without a session, or with an old one, signs in first and then comes back to the start of this. */
function signInFirst({ id }: Provider, webUrl: string, returnTo: string, ...cookies: string[]): Response {
  const start = `/api/auth/${id}/connect/start?${new URLSearchParams({ returnTo })}`
  const query = new URLSearchParams({ reason: 'link', returnTo: start })
  return redirect(new URL(`/login?${query}`, webUrl), ...cookies)
}

/** GET /api/auth/<provider>/connect/start?returnTo=/path */
async function start(provider: Provider, request: Request): Promise<Response> {
  const settings = readSettings(provider)
  // The account page explains it, and offers the way that works without it.
  if (!settings) return redirect(new URL(`/account?${provider.id}=not_configured`, loadWebConfig(process.env).webUrl))
  const { auth, client, webUrl, redirectUri } = settings
  const asked = new URL(request.url).searchParams.get('returnTo')
  const returnTo = asked ? safeReturnPath(asked) : DEFAULT_RETURN
  const session = await requestSession(auth, request.headers.get('cookie'))
  if (!session) return signInFirst(provider, webUrl, returnTo)
  const state = generateState()
  const codeVerifier = generateCodeVerifier()
  const sid = sessionHash(session.sessionId)
  const flow = { provider: provider.id, state, codeVerifier, returnTo, startedAt: Date.now(), sid }
  const url = provider.authorizationUrl(client, redirectUri, state, codeVerifier)
  return redirect(url, flowCookie(webUrl, flow, LINK_COOKIE))
}

/**
 * GET /api/auth/<provider>/connect/callback. It always goes back to where the flow started, with
 * `<provider>=connected` or `<provider>=<what went wrong>` in the address.
 */
async function finish(provider: Provider, request: Request): Promise<Response> {
  const settings = readSettings(provider)
  if (!settings) return answer('not_configured')
  const { auth, client, webUrl, redirectUri } = settings
  const cleared = clearedFlowCookie(webUrl, LINK_COOKIE)
  const flow = readFlow(webUrl, request.headers.get('cookie'), LINK_COOKIE)
  const back = (outcome: string, ...cookies: string[]) => {
    const url = new URL(safeReturnPath(flow?.returnTo ?? DEFAULT_RETURN), webUrl)
    url.searchParams.set(provider.id, outcome)
    return redirect(url, cleared, ...cookies)
  }

  const params = new URL(request.url).searchParams
  // The browser drops the cookie when it expires, so a missing one most likely means the same.
  if (!flow || Date.now() - flow.startedAt > FLOW_SECONDS * 1000) return back('state_expired')
  if (flow.provider !== provider.id || params.get('state') !== flow.state) return back('state_invalid')
  if (params.get('error') === 'access_denied') return back('consent_denied')
  const code = params.get('code')
  if (params.get('error') || !code) return back('provider_error')
  const session = await requestSession(auth, request.headers.get('cookie'))
  if (!session) return signInFirst(provider, webUrl, flow.returnTo, cleared)
  // Someone else may have signed in to this browser meanwhile. They must not get this account.
  if (flow.sid !== sessionHash(session.sessionId)) return back('state_invalid')

  try {
    const proof = await provider.prove(client, redirectUri, code, flow.codeVerifier)
    const { sessionId, connectProblem } = await linkAtApi(auth, session, proof)
    const renewed = sessionId
      ? [await sessionCookie(webUrl, auth.sessionSecret, { sessionId, userId: session.userId })]
      : []
    return back(connectProblem ?? 'connected', ...renewed)
  } catch (error) {
    const reason = error instanceof LinkFailure || error instanceof SignInFailure ? error.code : 'link_failed'
    if (reason === 'recent_sign_in_required' || reason === 'session_ended') {
      return signInFirst(provider, webUrl, flow.returnTo, cleared)
    }
    return back(reason)
  }
}

export const startGitHubLink = (request: Request): Promise<Response> => start(github, request)
export const finishGitHubLink = (request: Request): Promise<Response> => finish(github, request)
export const startGoogleLink = (request: Request): Promise<Response> => start(google, request)
export const finishGoogleLink = (request: Request): Promise<Response> => finish(google, request)

/** POST /api/auth/unlink with `{ provider }`. The same-origin check in proxy.ts covers it. */
export async function unlink(request: Request): Promise<Response> {
  const auth = readWebAuth()
  const session = auth && (await requestSession(auth, request.headers.get('cookie')))
  if (!auth || !session) return answer('session_ended')
  const input = UnlinkInputSchema.safeParse(await request.json().catch(() => null)).data
  if (!input) return answer('not_linked')
  try {
    const sessionId = await unlinkAtApi(auth, session, input.provider)
    const cookie = await sessionCookie(auth.webUrl, auth.sessionSecret, { sessionId, userId: session.userId })
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store', 'set-cookie': cookie } })
  } catch (error) {
    return answer(error instanceof LinkFailure ? error.code : 'link_failed')
  }
}
