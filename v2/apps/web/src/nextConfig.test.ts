import { expect, it } from 'vitest'
import nextConfig from '../next.config.ts'

// The Content-Security-Policy is set by the proxy, with a nonce for each request: proxy.test.ts.
it('protects every page and route with headers', async () => {
  const rules = await nextConfig.headers!()

  expect(rules.map(({ source }) => source)).toEqual(['/:path*'])
  expect(Object.fromEntries(rules[0]!.headers.map(({ key, value }) => [key, value]))).toEqual({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Strict-Transport-Security': 'max-age=31536000',
  })
  expect(nextConfig.poweredByHeader).toBe(false)
})
