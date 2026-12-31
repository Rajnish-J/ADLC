// Connecting a signed-in person's GitHub account, so that commits and branches are made as them (ADR 0009). The web
// app only carries the code to the API, which trades it for tokens: no GitHub token ever reaches the web app.
import 'server-only'
import { API_BASE_PATH } from '@adlc/contracts'
import { loadWebConfig } from '@adlc/core/env'
import { generateCodeVerifier, generateState } from 'arctic'
import { mintBearer } from './apiClient.ts'
import { clearedFlowCookie, CONNECT_COOKIE, FLOW_SECONDS, flowCookie, readFlow } from './flowCookie.ts'
import { gitHubAuthorizationUrl } from './github.ts'
import { safeReturnPath } from './returnPath.ts'
import { sessionHash } from './sessionCookie.ts'
import { readWebAuth, requestSession } from './webAuth.ts'

const CALLBACK_PATH = '/api/auth/github/connect/callback'
const DEFAULT_RETURN = '/account'
const TIMEOUT_MS = 30_000

/** Null when GitHub or sessions are not configured. */
function readSettings() {
  const { github, webUrl } = loadWebConfig(process.env)
  const auth = readWebAuth()
  return github && auth ? { auth, client: github, webUrl, redirectUri: new URL(CALLBACK_PATH, webUrl).href } : null
}

function redirect(url: URL, cookie?: string): Response {
  const headers = new Headers({ 'cache-control': 'no-store', location: url.href })
  if (cookie) headers.set('set-cookie', cookie)
  return new Response(null, { status: 302, headers })
}

const notConfigured = () =>
  Response.json(
    { error: 'not_configured', message: 'GitHub sign-in is not configured.' },
    { status: 503, headers: { 'cache-control': 'no-store' } },
  )

/** Someone without a session signs in first, and then comes back here. */
function signInFirst(webUrl: string, returnTo: string): Response {
  const start = `/api/auth/github/connect/start?${new URLSearchParams({ returnTo })}`
  return redirect(new URL(`/login?${new URLSearchParams({ returnTo: start })}`, webUrl))
}

/** GET /api/auth/github/connect/start?returnTo=/path */
export async function startGitHubConnect(request: Request): Promise<Response> {
  const settings = readSettings()
  if (!settings) return notConfigured()
  const { auth, client, webUrl, redirectUri } = settings
  const asked = new URL(request.url).searchParams.get('returnTo')
  const returnTo = asked ? safeReturnPath(asked) : DEFAULT_RETURN
  const session = await requestSession(auth, request.headers.get('cookie'))
  if (!session) return signInFirst(webUrl, returnTo)
  const state = generateState()
  const codeVerifier = generateCodeVerifier()
  const sid = sessionHash(session.sessionId)
  const flow = { provider: 'github' as const, state, codeVerifier, returnTo, startedAt: Date.now(), sid }
  const url = gitHubAuthorizationUrl(client, redirectUri, state, codeVerifier)
  return redirect(url, flowCookie(webUrl, flow, CONNECT_COOKIE))
}

/**
 * GET /api/auth/github/connect/callback. It always goes back to where the flow started, with `github=connected` or
 * `github=<what went wrong>` in the address.
 */
export async function finishGitHubConnect(request: Request): Promise<Response> {
  const settings = readSettings()
  if (!settings) return notConfigured()
  const { auth, webUrl } = settings
  const cookie = clearedFlowCookie(webUrl, CONNECT_COOKIE)
  const flow = readFlow(webUrl, request.headers.get('cookie'), CONNECT_COOKIE)
  const back = (outcome: string) => {
    const url = new URL(safeReturnPath(flow?.returnTo ?? DEFAULT_RETURN), webUrl)
    url.searchParams.set('github', outcome)
    return redirect(url, cookie)
  }

  const params = new URL(request.url).searchParams
  // The browser drops the cookie when it expires, so a missing one most likely means the same.
  if (!flow || Date.now() - flow.startedAt > FLOW_SECONDS * 1000) return back('state_expired')
  if (params.get('state') !== flow.state) return back('state_invalid')
  if (params.get('error') === 'access_denied') return back('consent_denied')
  const code = params.get('code')
  if (params.get('error') || !code) return back('provider_error')
  const session = await requestSession(auth, request.headers.get('cookie'))
  if (!session) return signInFirst(webUrl, flow.returnTo)
  // Someone else may have signed in to this browser meanwhile. They must not get this GitHub account.
  if (flow.sid !== sessionHash(session.sessionId)) return back('state_invalid')

  try {
    const response = await fetch(new URL(`${API_BASE_PATH}/me/github-authorization`, auth.apiUrl), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await mintBearer(auth, session)}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ code, codeVerifier: flow.codeVerifier }),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (response.ok) return back('connected')
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null
    return back(typeof body?.error === 'string' ? body.error : 'connect_failed')
  } catch {
    return back('connect_failed')
  }
}
