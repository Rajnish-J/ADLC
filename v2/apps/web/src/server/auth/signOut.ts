// Sign-out (ADR 0006, Revocation). It is a POST, so the same-origin check in proxy.ts covers it.
import 'server-only'
import { loadWebConfig } from '@adlc/core/env'
import { signOutAtApi } from './apiClient.ts'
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
  const headers = new Headers({ 'cache-control': 'no-store', location: new URL('/login', webUrl).href })
  headers.append('set-cookie', clearedSessionCookie(webUrl))
  // 303 makes the browser follow with a GET.
  return new Response(null, { status: 303, headers })
}
