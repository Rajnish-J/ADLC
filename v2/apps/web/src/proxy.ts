// Runs before every page and route.
// - The same-origin check against CSRF, for every request that can change something (ADR 0006, CSRF). Routes do not
//   opt in.
// - The Content-Security-Policy, with a new nonce for each request (#133).
import { loadWebConfig } from '@adlc/core/env'
import { NextResponse } from 'next/server'
import { contentSecurityPolicy, newNonce, NONCE_HEADER } from './csp.ts'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

function isSameOrigin(headers: Headers): boolean {
  const site = headers.get('sec-fetch-site')
  if (site !== null) return site === 'same-origin'
  // Compared with WEB_URL, never with Host, which the sender chooses.
  return headers.get('origin') === new URL(loadWebConfig(process.env).webUrl).origin
}

export function proxy(request: Request): Response {
  const nonce = newNonce()
  const policy = contentSecurityPolicy(nonce, process.env.NODE_ENV === 'development')
  let response: Response
  if (SAFE_METHODS.has(request.method) || isSameOrigin(request.headers)) {
    // Next.js reads the nonce from the policy in the request, and the layout from its own header.
    const headers = new Headers(request.headers)
    headers.set(NONCE_HEADER, nonce)
    headers.set('content-security-policy', policy)
    response = NextResponse.next({ request: { headers } })
  } else {
    response = Response.json({ error: 'forbidden', message: 'This request came from another site.' }, { status: 403 })
  }
  response.headers.set('content-security-policy', policy)
  return response
}
