// The same-origin check against CSRF, for every request that can change something (ADR 0006, CSRF). Routes do not
// opt in.
import { loadWebConfig } from '@adlc/core/env'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

function isSameOrigin(headers: Headers): boolean {
  const site = headers.get('sec-fetch-site')
  if (site !== null) return site === 'same-origin'
  // Compared with WEB_URL, never with Host, which the sender chooses.
  return headers.get('origin') === new URL(loadWebConfig(process.env).webUrl).origin
}

/** Returning nothing lets the request through. */
export function proxy(request: Request): Response | undefined {
  if (SAFE_METHODS.has(request.method) || isSameOrigin(request.headers)) return
  return Response.json({ error: 'forbidden', message: 'This request came from another site.' }, { status: 403 })
}
