import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { contentSecurityPolicy } from './csp.ts'
import { proxy } from './proxy.ts'

beforeEach(() => vi.stubEnv('WEB_URL', 'https://adlc.example.com'))
afterEach(() => vi.unstubAllEnvs())

const send = (method: string, headers: Record<string, string> = {}) =>
  proxy(new Request('https://adlc.example.com/api/v1/things', { method, headers }))

/** Whether the proxy let the request go on to the page or route. */
const passed = (response: Response) => response.headers.get('x-middleware-next') === '1'

/** The directives of a policy, by name. */
const directives = (policy: string) =>
  Object.fromEntries(policy.split('; ').map((directive) => [directive.split(' ')[0], directive.split(' ').slice(1)]))

describe('the same-origin check', () => {
  it.each(['GET', 'HEAD', 'OPTIONS'])('lets %s through', (method) => {
    expect(passed(send(method, { 'sec-fetch-site': 'cross-site' }))).toBe(true)
  })

  it.each([{ 'sec-fetch-site': 'same-origin' }, { origin: 'https://adlc.example.com' }] as Record<string, string>[])(
    'allows a mutation with %j',
    (headers) => {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(passed(send(method, headers))).toBe(true)
    },
  )

  it.each([
    {},
    { origin: 'null' },
    { origin: 'https://evil.example' },
    { origin: 'https://evil.example', host: 'evil.example', 'x-forwarded-host': 'evil.example' },
    { 'sec-fetch-site': 'same-site', origin: 'https://adlc.example.com' },
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': 'none' },
  ] as Record<string, string>[])('refuses a mutation with %j', (headers) => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const response = send(method, headers)
      expect(response.status).toBe(403)
      expect(passed(response)).toBe(false)
    }
  })
})

describe('the Content-Security-Policy', () => {
  const nonceOf = (response: Response) =>
    /'nonce-([^']+)'/.exec(response.headers.get('content-security-policy') ?? '')?.[1]

  it('has a new nonce for each request, and goes on every answer, a refusal too', () => {
    const [first, second] = [send('GET'), send('GET')]
    expect(nonceOf(first)).toMatch(/^[A-Za-z0-9+/]{22}==$/)
    expect(nonceOf(first)).not.toBe(nonceOf(second))
    expect(send('POST', { 'sec-fetch-site': 'cross-site' }).headers.get('content-security-policy')).toContain(
      "frame-ancestors 'none'",
    )
  })

  it('hands the same policy and its nonce on to Next.js and the layout', () => {
    const response = send('GET')
    const nonce = nonceOf(response)!
    // NextResponse.next passes the changed request headers on like this.
    expect(response.headers.get('x-middleware-request-x-nonce')).toBe(nonce)
    expect(response.headers.get('x-middleware-request-content-security-policy')).toBe(
      response.headers.get('content-security-policy'),
    )
  })

  it.each([false, true])('allows no inline script without the nonce (development: %s)', (dev) => {
    const policy = directives(contentSecurityPolicy('abc', dev))
    expect(policy['script-src']).toEqual([
      "'self'",
      "'nonce-abc'",
      "'strict-dynamic'",
      ...(dev ? ["'unsafe-eval'"] : []),
    ])
    expect(policy['script-src']).not.toContain("'unsafe-inline'")
    expect(policy).toMatchObject({
      'default-src': ["'self'"],
      'object-src': ["'none'"],
      'base-uri': ["'none'"],
      'form-action': ["'self'"],
      'frame-ancestors': ["'none'"],
      'connect-src': ["'self'"],
    })
  })
})
