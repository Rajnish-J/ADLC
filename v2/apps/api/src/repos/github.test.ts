import { generateKeyPairSync } from 'node:crypto'
import { decodeJwt } from 'jose'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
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

describe('reading CI and deployments', () => {
  it('asks for each right alone, to read, and keeps the token for the files as it was', async () => {
    let minted = 0
    const { calls, fetch } = fake({
      '/app/installations/7/access_tokens': () =>
        Response.json({ token: `ghs_${++minted}`, expires_at: new Date(NOW + 3_600_000).toISOString() }),
    })
    const github = new GitHubClient({ app, fetch, now: () => NOW })
    const tokens = [
      await github.installationToken(7),
      await github.readToken(7, 'actions'),
      await github.readToken(7, 'deployments'),
      await github.readToken(7, 'actions'),
    ]
    expect(tokens).toEqual(['ghs_1', 'ghs_2', 'ghs_3', 'ghs_2'])
    expect(calls.map(({ init }) => (JSON.parse(init.body as string) as { permissions: object }).permissions)).toEqual([
      { contents: 'read', metadata: 'read' },
      { actions: 'read', metadata: 'read' },
      { deployments: 'read', metadata: 'read' },
    ])
  })

  it('says that a right is missing, and still gives the token for the files', async () => {
    const github = new GitHubClient({
      app,
      now: () => NOW,
      fetch: (async (_url: string, { body }: RequestInit) =>
        String(body).includes('actions')
          ? new Response('', { status: 422 })
          : Response.json({ token: 'ghs_1', expires_at: new Date(NOW + 3_600_000).toISOString() })) as typeof fetch,
    })
    await expect(github.readToken(7, 'actions')).rejects.toMatchObject({ code: 'github_missing_rights' })
    expect(await github.installationToken(7)).toBe('ghs_1')
  })

  it.each([
    [() => new Response('', { status: 403 }), 'github_missing_rights'],
    [() => new Response('', { status: 403, headers: { 'retry-after': '60' } }), 'github_rate_limited'],
    [() => new Response('', { status: 404 }), 'github_not_found'],
    [() => new Response('', { status: 401 }), 'token_rejected'],
    [() => Response.json([]), 'github_error'],
  ])('tells apart why it cannot read (%#)', async (answer, code) => {
    const { calls, fetch } = fake({ '/repos/acme/shop/actions/runs': answer })
    const read = new GitHubClient({ fetch }).get('/repos/acme/shop/actions/runs', null, z.object({}))
    await expect(read).rejects.toMatchObject({ code })
    // Without an account there is no credential to send.
    expect(calls[0]!.init.headers).not.toHaveProperty('Authorization')
  })

  it('does not send the token to where a file lies, and stops at the size that is allowed', async () => {
    const seen: { host: string; hasToken: boolean }[] = []
    const send = (place: string | null, status = 302) =>
      new GitHubClient({
        fetch: (async (url: string, { headers }: RequestInit) => {
          seen.push({ host: new URL(url).host, hasToken: Boolean(headers && 'Authorization' in headers) })
          if (!url.startsWith('https://api.github.com')) return new Response('12345')
          return new Response(null, { status, headers: place ? { location: place } : {} })
        }) as typeof fetch,
      })
    const file = await send('https://files.example.com/a.zip').artifact('/x', 'secret', 5)
    expect(Buffer.from(file!).toString()).toBe('12345')
    expect(seen).toEqual([
      { host: 'api.github.com', hasToken: true },
      { host: 'files.example.com', hasToken: false },
    ])
    expect(await send('https://files.example.com/a.zip').artifact('/x', 'secret', 4)).toBeNull()
    expect(await send(null, 410).artifact('/x', 'secret', 5)).toBeNull()
    await expect(send('http://10.0.0.1/').artifact('/x', 'secret', 5)).rejects.toMatchObject({ code: 'github_error' })
  })
})

describe('archive', () => {
  const PART = new Uint8Array(1024 * 1024)
  /** A zip that never ends. It counts the parts that were taken from it. */
  function endless() {
    const seen = { parts: 0, stopped: false }
    const fetch = (async (url: string, { signal }: RequestInit) => {
      if (!url.startsWith('https://codeload.github.com/')) {
        return new Response(null, { status: 302, headers: { location: 'https://codeload.github.com/acme/shop/zip' } })
      }
      signal!.addEventListener('abort', () => (seen.stopped = true))
      const pull = (controller: ReadableStreamDefaultController) => {
        seen.parts += 1
        controller.enqueue(PART)
      }
      return new Response(new ReadableStream({ pull }))
    }) as typeof globalThis.fetch
    return { seen, github: new GitHubClient({ fetch }) }
  }

  it('takes no more from GitHub than is read, and stops when the reader leaves', async () => {
    const { seen, github } = endless()
    const file = (await github.archive('/repos/acme/shop/zipball/main', null))!
    let read = 0
    for await (const part of file) {
      read += (part as Uint8Array).length
      if (read >= 20 * PART.length) break
    }
    // Only a few are on their way.
    expect(seen.parts).toBeLessThan(25)
    // The end reaches the download a moment after the reader left.
    await vi.waitFor(() => expect(seen.stopped).toBe(true))
    // Nothing more is taken from then on.
    const { parts } = seen
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(seen.parts).toBe(parts)
  })

  it('downloads nothing when it only checks', async () => {
    const { seen, github } = endless()
    expect(await github.archive('/repos/acme/shop/zipball/main', null, { check: true })).toBeNull()
    expect(seen.parts).toBe(0)
  })
})
