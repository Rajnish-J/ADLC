import { signInPageFor } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import ConnectPage from './page.tsx'

const ADA = { user: { displayName: 'Ada', email: 'ada@example.com' } }
const state = { me: null as typeof ADA | null, providers: [] as string[] }
vi.mock('server-only', () => ({}))
vi.mock('../../../server/auth/findMe.ts', () => ({ findMe: async () => state.me }))
vi.mock('../../../server/auth/getMe.ts', () => ({
  getMe: async (here: string) => {
    if (!state.me) throw new Error(`login ${here}`)
    return state.me
  },
}))
vi.mock('../../../server/auth/getFromApi.ts', () => ({
  getFromApi: async () => ({
    identities: state.providers.map((provider) => ({
      provider,
      email: 'ada@example.com',
      linkedAt: '2027-01-01T00:00:00.000Z',
    })),
  }),
}))
// Its parts need the app around them.
vi.mock('../../../components/Page.tsx', () => ({ Page: ({ children }: { children: unknown }) => children }))

const key = 'a'.repeat(43)
const request = { name: 'LAPTOP', challenge: key, state: key, editor: 'vscode', method: 'github' } as const

beforeEach(() => {
  Object.assign(state, { me: ADA, providers: ['google'] })
  vi.stubEnv('AUTH_MODE', 'oauth')
  for (const name of ['GOOGLE', 'GITHUB']) {
    vi.stubEnv(`${name}_CLIENT_ID`, 'id')
    vi.stubEnv(`${name}_CLIENT_SECRET`, 'secret')
  }
})
afterEach(() => vi.unstubAllEnvs())

const render = async (query: Record<string, string> = request) =>
  renderToStaticMarkup(createElement('div', null, await ConnectPage({ searchParams: Promise.resolve(query) })))
/** The link, as it is in the page. */
const back = (path: string) =>
  `href="${path}?${new URLSearchParams({ returnTo: signInPageFor('', request) })}"`.replaceAll('&', '&amp;')

it('offers GitHub and Google to somebody who is not signed in, and comes back to the same request', async () => {
  state.me = null
  const html = await render()
  expect(html).toContain('on LAPTOP')
  expect(html).toContain(back('/api/auth/github/start'))
  expect(html).toContain(back('/api/auth/google/start'))
  vi.stubEnv('GOOGLE_CLIENT_ID', '')
  vi.stubEnv('GOOGLE_CLIENT_SECRET', '')
  expect(await render()).not.toContain('Google')
})

it('asks somebody who is signed in with Google to link GitHub, before the computer', async () => {
  const html = await render()
  expect(html).toContain('ada@example.com')
  expect(html).toContain(back('/api/auth/github/connect/start'))
  expect(html).not.toContain('Yes, sign in')
})

it('asks about the computer when GitHub is linked, and says that it was just linked', async () => {
  state.providers.push('github')
  const html = await render({ ...request, github: 'connected' })
  expect(html).toContain('GitHub is connected')
  expect(html).toContain('Yes, sign in')
  expect(html).not.toContain('Link GitHub')
})

it('says why GitHub could not be linked, and lets the person try again', async () => {
  const html = await render({ ...request, github: 'consent_denied' })
  expect(html).toContain('role="alert"')
  expect(html).toContain('Link GitHub')
})

it('asks as before when VS Code did not ask for GitHub, or the server has none', async () => {
  const { name, challenge, state: known, editor } = request
  const older = { name, challenge, state: known, editor }
  expect(await render(older)).toContain('Yes, sign in')
  state.me = null
  await expect(render(older)).rejects.toThrow('login /connect?')
  vi.stubEnv('GITHUB_CLIENT_ID', '')
  vi.stubEnv('GITHUB_CLIENT_SECRET', '')
  await expect(render()).rejects.toThrow('login /connect?')
  state.me = ADA
  expect(await render()).toContain('Yes, sign in')
})

it('uses the login page in dev mode, where nobody signs in with GitHub', async () => {
  vi.stubEnv('AUTH_MODE', 'dev')
  state.me = null
  await expect(render()).rejects.toThrow('login /connect?')
})
