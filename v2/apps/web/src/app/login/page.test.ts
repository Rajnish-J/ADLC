import { SIGN_IN_ERROR_DETAILS, SIGN_IN_ERRORS } from '@adlc/contracts'
import { createElement } from 'react'
import { prerender } from 'react-dom/static'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import LoginPage from './page.tsx'

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))

beforeEach(() => {
  vi.stubEnv('AUTH_MODE', 'oauth')
  vi.stubEnv('AUTH_SESSION_SECRET', '')
  vi.stubEnv('AUTH_SIGNING_KEY', '')
})
afterEach(() => vi.unstubAllEnvs())

// prerender, unlike renderToStaticMarkup, waits for the async dev picker.
async function render(query: { error?: string; returnTo?: string }) {
  const page = await LoginPage({ searchParams: Promise.resolve(query) })
  const { prelude } = await prerender(createElement('div', null, page))
  return (await new Response(prelude).text()).replaceAll('<!-- -->', '')
}

it('offers Google and GitHub, and returns to where the person was going', async () => {
  const html = await render({ returnTo: '/account' })
  expect(html).toContain('href="/api/auth/google/start?returnTo=%2Faccount"')
  expect(html).toContain('href="/api/auth/github/start?returnTo=%2Faccount"')
  expect(html).not.toContain('role="alert"')
})

it('shows the dev picker instead, in dev mode only', async () => {
  vi.stubEnv('AUTH_MODE', 'dev')
  const html = await render({})
  expect(html).toContain('To sign in, set AUTH_SESSION_SECRET')
  expect(html).not.toContain('/api/auth/google/start')
})

it.each(SIGN_IN_ERRORS)('explains %s', async (code) => {
  const html = await render({ error: code })
  expect(html).toContain('role="alert"')
  expect(html).toContain(SIGN_IN_ERROR_DETAILS[code].message.replaceAll("'", '&#x27;'))
})

it('ignores a code it does not know', async () => {
  const html = await render({ error: '<script>alert(1)</script>' })
  expect(html).not.toContain('role="alert"')
  expect(html).not.toContain('alert(1)')
})
