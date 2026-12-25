import { generateKeyPairSync } from 'node:crypto'
import { decodeJwt } from 'jose'
import { describe, expect, it } from 'vitest'
import { GitHubClient } from './github.js'

const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs1',
  format: 'pem',
}) as string
const app = { appId: '42', privateKey: privateKey.replaceAll('\n', '\\n') }
const NOW = Date.parse('2027-01-01T00:00:00Z')

/** Answers by path and keeps what was asked. */
function fake(answers: Record<string, () => Response>) {
  const calls: { path: string; init: RequestInit }[] = []
  const send = async (url: string | URL | Request, init: RequestInit = {}) => {
    const { origin, pathname } = new URL(String(url))
    expect(origin).toBe('https://api.github.com')
    calls.push({ path: pathname, init })
    return answers[pathname]?.() ?? new Response('', { status: 404 })
  }
  return { calls, fetch: send as typeof fetch }
}

const bearer = (init: RequestInit) => (init.headers as Record<string, string>).Authorization!.slice('Bearer '.length)
const user = () => Response.json({ login: 'ada', type: 'User' })
const acme = () => Response.json({ login: 'acme', type: 'Organization' })

describe('checkToken', () => {
  it('returns the account, the kind of owner and the expiry', async () => {
    const github = new GitHubClient({
      fetch: fake({
        '/user': () =>
          Response.json(
            { login: 'ada', type: 'User' },
            { headers: { 'github-authentication-token-expiration': '2027-03-01 12:00:00 UTC' } },
          ),
        '/users/acme': acme,
      }).fetch,
    })
    expect(await github.checkToken('github_pat_ok', 'acme')).toEqual({
      account: 'ada',
      accountType: 'organization',
      expiresAt: new Date('2027-03-01T12:00:00Z'),
    })
  })

  it('refuses a classic token without sending it', async () => {
    const { calls, fetch } = fake({})
    await expect(new GitHubClient({ fetch }).checkToken('ghp_classic', 'acme')).rejects.toMatchObject({
      code: 'token_rejected',
    })
    expect(calls).toEqual([])
  })

  it.each([
    [{ '/user': () => new Response('', { status: 401 }) }, 'token_rejected'],
    [{ '/user': user }, 'owner_not_found'],
    [{ '/user': () => new Response('', { status: 500 }) }, 'github_error'],
    [{ '/user': () => Response.json({}) }, 'github_error'],
    [
      { '/user': () => new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0' } }) },
      'github_rate_limited',
    ],
  ])('fails closed (%#)', async (answers, code) => {
    const github = new GitHubClient({ fetch: fake(answers).fetch })
    await expect(github.checkToken('github_pat_x', 'acme')).rejects.toMatchObject({ code })
  })

  it('says when GitHub cannot be reached', async () => {
    const github = new GitHubClient({ fetch: () => Promise.reject(new Error('offline')) })
    await expect(github.checkToken('github_pat_x', 'acme')).rejects.toMatchObject({ code: 'github_unreachable' })
  })
})

describe('the GitHub App', () => {
  it('mints a token with a short JWT and reuses it until it is about to expire', async () => {
    let minted = 0
    let now = NOW
    const { calls, fetch } = fake({
      '/app/installations/7/access_tokens': () =>
        Response.json({ token: `ghs_${++minted}`, expires_at: new Date(now + 3_600_000).toISOString() }),
    })
    const github = new GitHubClient({ app, fetch, now: () => now })
    expect(await github.installationToken(7)).toBe('ghs_1')
    now += 54 * 60_000
    expect(await github.installationToken(7)).toBe('ghs_1')
    now += 2 * 60_000
    expect(await github.installationToken(7)).toBe('ghs_2')

    const jwt = decodeJwt(bearer(calls[0]!.init))
    expect(jwt).toEqual({ iss: '42', iat: NOW / 1000 - 60, exp: NOW / 1000 + 540 })
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ permissions: { contents: 'read', metadata: 'read' } })
  })

  it('reads an installation, and says when it is gone', async () => {
    const { fetch } = fake({
      '/app/installations/7': () =>
        Response.json({ account: { login: 'acme', type: 'Organization' }, repository_selection: 'selected' }),
    })
    const github = new GitHubClient({ app, fetch })
    expect(await github.getInstallation(7)).toEqual({
      owner: 'acme',
      accountType: 'organization',
      repositorySelection: 'selected',
      suspended: false,
    })
    await expect(github.getInstallation(8)).rejects.toMatchObject({ code: 'installation_not_found' })
  })

  it('is refused without settings, and with a key that is not one', async () => {
    const github = new GitHubClient()
    expect(github.hasApp).toBe(false)
    await expect(github.installationToken(7)).rejects.toMatchObject({ code: 'github_app_not_configured' })
    expect(() => new GitHubClient({ app: { appId: '1', privateKey: 'nope' } })).toThrow('PEM')
  })
})
