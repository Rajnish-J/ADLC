import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { devSignIn } from './devSignIn.ts'
import { finishGoogleSignIn, startGoogleSignIn } from './google.ts'
import { toLoginPage } from './signInRedirect.ts'

vi.mock('server-only', () => ({}))

const WEB = 'http://localhost:3000'
const BROWSER = { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }

beforeEach(() => {
  vi.stubEnv('WEB_URL', WEB)
  vi.stubEnv('AUTH_MODE', 'oauth')
  vi.stubEnv('GOOGLE_CLIENT_ID', '')
  vi.stubEnv('GOOGLE_CLIENT_SECRET', '')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const get = (path: string, headers: Record<string, string> = BROWSER) => new Request(WEB + path, { headers })

it.each<Record<string, string>>([{}, { accept: '*/*' }, { accept: 'application/json' }])(
  'leaves %j to the caller',
  (headers) => {
    expect(toLoginPage(get('/', headers), 'consent_denied')).toBeNull()
  },
)

it.each([
  ['/account', '/login?error=consent_denied&returnTo=%2Faccount'],
  ['https://evil.example', '/login?error=consent_denied'],
  ['/', '/login?error=consent_denied'],
  [null, '/login?error=consent_denied'],
])('sends a browser from %j to %s', (returnTo, location) => {
  const response = toLoginPage(get('/'), 'consent_denied', returnTo)!
  expect([response.status, response.headers.get('location')]).toEqual([303, location])
})

it('sends a browser whose sign-in cannot start back to the login page', async () => {
  const response = await startGoogleSignIn(get('/api/auth/google/start?returnTo=%2Faccount'))
  expect(response.headers.get('location')).toBe('/login?error=not_configured&returnTo=%2Faccount')
})

it('clears the flow cookie when the callback fails', async () => {
  const response = await finishGoogleSignIn(get('/api/auth/google/callback?code=x&state=y'))
  expect(response.headers.get('location')).toBe('/login?error=not_configured')
  expect(response.headers.get('set-cookie')).toContain('Max-Age=0')
})

it('does the same for dev sign-in', async () => {
  vi.stubEnv('AUTH_MODE', 'dev')
  vi.stubEnv('AUTH_SESSION_SECRET', '')
  const response = await devSignIn(new Request(`${WEB}/api/auth/dev/sign-in`, { method: 'POST', headers: BROWSER }))
  expect([response.status, response.headers.get('location')]).toEqual([303, '/login?error=not_configured'])
})
