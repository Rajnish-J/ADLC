import { expect, it } from 'vitest'
import { TOKEN, WEB_URL } from '../testing/platform.js'
import { FakeSecrets } from '../testing/vscode.js'
import { CREDENTIALS_KEY, CredentialStore, parsePlatformUrl, tokenProblem } from './credentials.js'

it.each([
  ['https://api.example.com', 'https://api.example.com'],
  ['  https://API.example.com:8443/adlc//?a=1#b ', 'https://api.example.com:8443/adlc'],
  ['http://localhost:4000/', 'http://localhost:4000'],
  ['http://127.0.0.1:4000', 'http://127.0.0.1:4000'],
  ['http://[::1]:4000', 'http://[::1]:4000'],
])('accepts %s', (input, url) => {
  expect(parsePlatformUrl(input)).toEqual({ url })
})

it.each([
  ['', 'full address'],
  ['localhost:4000', 'full address'],
  ['ftp://example.com', 'full address'],
  ['http://api.example.com', 'Use https'],
  ['http://localhost.example.com', 'Use https'],
  ['http://127.0.0.1.example.com', 'Use https'],
  ['https://ada:secret@example.com', 'password out'],
])('refuses the address "%s"', (input, problem) => {
  expect(parsePlatformUrl(input)).toEqual({ problem: expect.stringContaining(problem) })
})

it('knows a personal access token by its prefix', () => {
  expect(tokenProblem(` ${TOKEN} `)).toBeUndefined()
  for (const input of ['', 'sdlc_pat_', 'ghp_abc', `${TOKEN}\nx-other: 1`]) {
    expect(tokenProblem(input)).toContain('sdlc_pat_')
  }
})

it('stores, reads and removes a sign-in', async () => {
  const secrets = new FakeSecrets()
  const store = new CredentialStore(secrets)
  const credentials = { url: 'https://api.example.com', webUrl: WEB_URL, token: TOKEN }
  expect(await store.read()).toBeNull()
  await store.write(credentials)
  expect([...secrets.values.keys()]).toEqual([CREDENTIALS_KEY])
  expect(await new CredentialStore(secrets).read()).toEqual(credentials)
  await store.clear()
  expect(await store.read()).toBeNull()
  expect(secrets.values.size).toBe(0)
})

it.each([
  'not json',
  'null',
  '{}',
  JSON.stringify({ url: 'http://evil.example.com', webUrl: WEB_URL, token: TOKEN }),
  JSON.stringify({ url: 'https://api.example.com', webUrl: WEB_URL, token: 'ghp_abc' }),
])('treats the unusable entry %s as signed out', async (value) => {
  const secrets = new FakeSecrets()
  secrets.values.set(CREDENTIALS_KEY, value)
  expect(await new CredentialStore(secrets).read()).toBeNull()
})
