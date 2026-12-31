// Dev mode sign-in (ADR 0006, Dev bypass). It is a POST, so the same-origin check in proxy.ts covers it.
import 'server-only'
import { loadWebConfig } from '@adlc/core/env'
import { devSignInAtApi } from './apiClient.ts'
import { safeReturnPath } from './returnPath.ts'
import { sessionCookie, sessionHash } from './sessionCookie.ts'
import { toLoginPage } from './signInRedirect.ts'
import { readWebAuth, requestSession } from './webAuth.ts'

const answer = (status: number, error: string, message: string) =>
  Response.json({ error, message }, { status, headers: { 'cache-control': 'no-store' } })

/** POST /api/auth/dev/sign-in with the form fields `userId` and `returnTo`. */
export async function devSignIn(request: Request): Promise<Response> {
  const { authMode, webUrl } = loadWebConfig(process.env)
  if (authMode !== 'dev') return answer(404, 'not_found', 'There is nothing here.')
  const auth = readWebAuth()
  if (!auth) {
    return (
      toLoginPage(request, 'not_configured') ?? answer(503, 'not_configured', 'This sign-in method is not configured.')
    )
  }
  const form = await request.formData().catch(() => null)
  const userId = form?.get('userId')
  if (typeof userId !== 'string') return answer(400, 'invalid_request', 'Choose a user.')
  const returnTo = form?.get('returnTo')
  const previous = await requestSession(auth, request.headers.get('cookie'))
  try {
    const session = await devSignInAtApi(auth, {
      userId,
      previousSid: previous ? sessionHash(previous.sessionId) : undefined,
    })
    const headers = new Headers({
      'cache-control': 'no-store',
      location: new URL(safeReturnPath(typeof returnTo === 'string' ? returnTo : null), webUrl).href,
    })
    headers.append('set-cookie', await sessionCookie(webUrl, auth.sessionSecret, session))
    // 303 makes the browser follow with a GET.
    return new Response(null, { status: 303, headers })
  } catch (error) {
    console.error('Dev sign-in failed:', error instanceof Error ? error.message : 'unknown error')
    return (
      toLoginPage(request, 'sign_in_failed', typeof returnTo === 'string' ? returnTo : null) ??
      answer(502, 'sign_in_failed', 'Sign-in is not available right now. Try again later.')
    )
  }
}
