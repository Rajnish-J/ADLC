// The Content-Security-Policy of every page and route (#133). The proxy makes a new nonce for each request and sends
// this policy both to the browser and to Next.js, which reads the nonce from it and puts it on its own scripts.
import { randomBytes } from 'node:crypto'

/** The request header that carries the nonce to the layout, for the scripts the app writes itself. */
export const NONCE_HEADER = 'x-nonce'

/** 128 random bits. */
export const newNonce = (): string => randomBytes(16).toString('base64')

/**
 * - Scripts run only with the nonce, or when a script that has it loads them (`strict-dynamic`). Never inline without
 *   it. React needs `eval` in development only, to rebuild error stacks.
 * - Styles may be inline: Monaco, the canvas and the layout set them at run time, and a style cannot run code.
 * - Everything is loaded from this origin: the fonts are bundled by next/font, and Monaco and its worker by the app.
 *   Live events and the HMR socket of `next dev` are same-origin too.
 */
export function contentSecurityPolicy(nonce: string, dev: boolean): string {
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : [])],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'"],
    'worker-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'self'"],
    // No other site may show our pages in a frame (ADR 0006, CSRF).
    'frame-ancestors': ["'none'"],
  }
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ')
}
