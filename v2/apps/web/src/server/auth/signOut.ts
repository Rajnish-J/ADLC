// Sign-out (ADR 0006, Revocation). It is a POST, so the same-origin check in proxy.ts covers it.
import 'server-only'
import { loadWebConfig } from '@adlc/core/env'
import { signOutAtApi, signOutEverywhereAtApi } from './apiClient.ts'
import { clearedSessionCookie } from './sessionCookie.ts'
import { readWebAuth, requestSession } from './webAuth.ts'

/** POST /api/auth/sign-out */
export async function signOut(request: Request): Promise<Response> {
  const { webUrl } = loadWebConfig(process.env)
  const auth = readWebAuth()
  const session = auth && (await requestSession(auth, request.headers.get('cookie')))
  if (auth && session) {
    try {
      await signOutAtApi(auth, session)
    } catch (error) {
      // The browser is signed out either way. The session row then expires on its own.
      console.error('Sign-out did not reach the API:', error instanceof Error ? error.message : 'unknown error')
    }
  }
  return toLogin(webUrl)
}

/**
 * POST /api/auth/sign-out-everywhere with the form field `revokeTokens`, present when the box is ticked. Unlike
 * sign-out, it claims success only when the API confirmed it: other devices stay signed in otherwise.
 */
export async function signOutEverywhere(request: Request): Promise<Response> {
  const { webUrl } = loadWebConfig(process.env)
  const auth = readWebAuth()
  const session = auth && (await requestSession(auth, request.headers.get('cookie')))
  if (!auth || !session) return ended()
  const form = await request.formData().catch(() => null)
  if (!form) return answer(400, 'invalid_request', 'The request is not valid.')
  try {
    if (!(await signOutEverywhereAtApi(auth, session, form.has('revokeTokens')))) return ended()
  } catch (error) {
    console.error('Sign-out everywhere failed:', error instanceof Error ? error.message : 'unknown error')
    return answer(502, 'sign_out_failed', 'Signing out everywhere was not confirmed. Try again.')
  }
  return toLogin(webUrl)
}

const answer = (status: number, error: string, message: string) =>
  Response.json({ error, message }, { status, headers: { 'cache-control': 'no-store' } })

const ended = () => answer(401, 'unauthorized', 'Your session has ended. Sign in again, then retry.')

function toLogin(webUrl: string): Response {
  const headers = new Headers({ 'cache-control': 'no-store', location: new URL('/login', webUrl).href })
  headers.append('set-cookie', clearedSessionCookie(webUrl))
  // 303 makes the browser follow with a GET.
  return new Response(null, { status: 303, headers })
}
