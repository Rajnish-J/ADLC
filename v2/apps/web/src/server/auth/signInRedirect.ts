// A sign-in that fails in a browser goes back to /login, which explains the code (SIGN_IN_ERROR_DETAILS).
import 'server-only'
import type { SignInErrorCode } from '@adlc/contracts'
import { safeReturnPath } from './returnPath.ts'

/** Null for a request that does not accept a page. Its caller then answers with JSON. */
export function toLoginPage(
  request: Request,
  code: SignInErrorCode,
  returnTo?: string | null,
  headers: Headers = new Headers({ 'cache-control': 'no-store' }),
): Response | null {
  if (!request.headers.get('accept')?.includes('text/html')) return null
  const query = new URLSearchParams({ error: code })
  const path = safeReturnPath(returnTo ?? null)
  if (path !== '/') query.set('returnTo', path)
  const result = new Headers(headers)
  // Relative, so that it works whatever the settings are. 303 makes the browser follow with a GET.
  result.set('location', `/login?${query}`)
  return new Response(null, { status: 303, headers: result })
}
