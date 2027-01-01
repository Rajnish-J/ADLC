import type { Me } from '@adlc/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ME, TOKEN, WEB_URL } from '../testing/platform.js'
import { FakeSecrets } from '../testing/vscode.js'
import { PlatformError } from './client.js'
import { Connection, RECHECK_MS, type ConnectionState } from './connection.js'
import { CREDENTIALS_KEY, CredentialStore } from './credentials.js'

const URL = 'https://api.example.com'
const refused = () => new PlatformError('refused', 'No.')
const unreachable = () => new PlatformError('unreachable', 'Nobody home.')

let secrets: FakeSecrets
let store: CredentialStore
const me = vi.fn<(token: string) => Promise<Me>>()
const platform = vi.fn(async () => ({ webUrl: WEB_URL }))
const revoke = vi.fn<(token: string) => Promise<void>>()
const connections: Connection[] = []

beforeEach(() => {
  vi.useFakeTimers()
  secrets = new FakeSecrets()
  store = new CredentialStore(secrets)
  me.mockReset().mockResolvedValue(ME)
  revoke.mockReset().mockResolvedValue()
})
afterEach(() => {
  for (const connection of connections.splice(0)) connection.dispose()
  vi.useRealTimers()
})

/** One window. Like the extension, it hears about every change of the secrets, unless the message gets lost. */
function openWindow({ hears = true } = {}) {
  const seen: ConnectionState['status'][] = []
  const connection = new Connection(
    store,
    ({ token }) => ({ me: () => me(token), platform, revokeToken: () => revoke(token) }),
    ({ status }) => seen.push(status),
  )
  connections.push(connection)
  if (hears) secrets.onDidChange(() => void connection.reload())
  return { connection, seen }
}
const settle = () => vi.advanceTimersByTimeAsync(0)
const storeToken = (token = TOKEN) => store.write({ url: URL, webUrl: WEB_URL, token })

async function openSignedIn() {
  await storeToken()
  const window = openWindow()
  await window.connection.reload()
  await settle()
  return window
}

it('starts signed out when nothing is stored', async () => {
  const { connection } = openWindow()
  expect(connection.state.status).toBe('connecting')
  await connection.reload()
  expect(connection.state).toEqual({ status: 'signedOut' })
  expect(connection.webUrl).toBeNull()
  expect(me).not.toHaveBeenCalled()
})

it('starts signed out when secret storage does not work', async () => {
  secrets.get = () => Promise.reject(new Error('locked'))
  const { connection } = openWindow()
  await connection.reload()
  expect(connection.state).toEqual({ status: 'signedOut' })
})

it('connects with the stored sign-in', async () => {
  const { connection, seen } = await openSignedIn()
  expect(connection.state).toEqual({ status: 'connected', url: URL, me: ME })
  expect(connection.webUrl).toBe(WEB_URL)
  expect(seen).toEqual(['connecting', 'connected'])
})

it('stores a sign-in only after the platform accepted it', async () => {
  const { connection } = openWindow()
  await connection.reload()
  me.mockRejectedValueOnce(refused())
  await expect(connection.signIn(URL, TOKEN)).rejects.toMatchObject({ failure: 'refused' })
  platform.mockRejectedValueOnce(unreachable())
  await expect(connection.signIn(URL, TOKEN)).rejects.toMatchObject({ failure: 'unreachable' })
  expect(secrets.values.size).toBe(0)
  expect(connection.state.status).toBe('signedOut')

  await connection.signIn(URL, TOKEN)
  await settle()
  expect(await store.read()).toEqual({ url: URL, webUrl: WEB_URL, token: TOKEN })
  expect(connection.state.status).toBe('connected')
})

it('keeps the sign-in while offline and tries again until it works', async () => {
  me.mockRejectedValueOnce(unreachable()).mockRejectedValueOnce(unreachable())
  const { connection, seen } = await openSignedIn()
  expect(connection.state).toEqual({ status: 'offline', url: URL, reason: 'Nobody home.' })
  expect(connection.webUrl).toBe(WEB_URL)
  await vi.advanceTimersByTimeAsync(RECHECK_MS)
  expect(connection.state.status).toBe('offline')
  await vi.advanceTimersByTimeAsync(RECHECK_MS)
  expect(seen).toEqual(['connecting', 'offline', 'offline', 'connected'])
  // Once connected, nothing polls.
  await vi.advanceTimersByTimeAsync(10 * RECHECK_MS)
  expect(me).toHaveBeenCalledTimes(3)
})

it('asks for a new sign-in when the token no longer works, and stops trying', async () => {
  const { connection } = await openSignedIn()
  me.mockRejectedValue(refused())
  await vi.advanceTimersByTimeAsync(RECHECK_MS)
  await connection.recheck()
  expect(connection.state).toEqual({ status: 'refused', url: URL })
  me.mockClear()
  await connection.recheck()
  await vi.advanceTimersByTimeAsync(10 * RECHECK_MS)
  expect(me).not.toHaveBeenCalled()
})

it('does not check again right after a good check', async () => {
  const { connection } = await openSignedIn()
  await connection.recheck()
  expect(me).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(RECHECK_MS)
  await Promise.all([connection.recheck(), connection.recheck()])
  expect(me).toHaveBeenCalledTimes(2)
})

it('revokes the token and forgets it', async () => {
  const { connection } = await openSignedIn()
  expect(await connection.signOut()).toBe(true)
  expect(revoke).toHaveBeenCalledWith(TOKEN)
  expect(secrets.values.size).toBe(0)
  expect(connection.state).toEqual({ status: 'signedOut' })
})

it.each([
  ['says so when the token could not be revoked', unreachable(), false],
  ['counts a token that was already refused as revoked', refused(), true],
])('forgets the token anyway, and %s', async (_name, error, revoked) => {
  const { connection } = await openSignedIn()
  revoke.mockRejectedValue(error)
  expect(await connection.signOut()).toBe(revoked)
  expect(secrets.values.size).toBe(0)
  expect(connection.state.status).toBe('signedOut')
})

it('follows a sign-in and a sign-out in another window', async () => {
  const first = openWindow().connection
  const second = openWindow().connection
  await Promise.all([first.reload(), second.reload()])
  await first.signIn(URL, TOKEN)
  await settle()
  expect(second.state.status).toBe('connected')
  await second.signOut()
  await settle()
  expect(first.state.status).toBe('signedOut')
  expect(first.webUrl).toBeNull()
})

it('does not sign out a window that hears late about a new sign-in', async () => {
  await store.write({ url: URL, webUrl: WEB_URL, token: 'sdlc_pat_old', isOwn: true })
  const [first, second] = [openWindow().connection, openWindow()]
  const third = openWindow({ hears: false })
  await Promise.all([first.reload(), second.connection.reload(), third.connection.reload()])
  await settle()
  const gone = new Set<string>()
  revoke.mockImplementation(async (token) => void gone.add(token))
  me.mockImplementation(async (token) => {
    if (gone.has(token)) throw refused()
    return ME
  })
  await first.signIn(URL, 'sdlc_pat_new', true)
  await settle()
  expect([...gone]).toEqual(['sdlc_pat_old'])
  await expect(third.connection.call((client) => client.me())).rejects.toMatchObject({ failure: 'refused' })
  await settle()
  for (const { connection, seen } of [second, third]) {
    expect(connection.state.status).toBe('connected')
    expect(seen).not.toContain('refused')
  }
  expect(await third.connection.call((client) => client.me())).toEqual(ME)
})

it('leaves a pasted token alone when the computer gets its own sign-in', async () => {
  const { connection } = await openSignedIn()
  await connection.signIn(URL, 'sdlc_pat_own', true)
  await settle()
  expect(revoke).not.toHaveBeenCalled()
  expect(await store.read()).toMatchObject({ token: 'sdlc_pat_own', isOwn: true })
})

it('stays signed in through years offline', async () => {
  const { connection } = await openSignedIn()
  me.mockRejectedValue(unreachable())
  await vi.advanceTimersByTimeAsync(RECHECK_MS)
  await connection.recheck()
  expect(connection.state.status).toBe('offline')
  vi.setSystemTime(Date.now() + 5 * 365 * 24 * 60 * 60 * 1000)
  me.mockResolvedValue(ME)
  await vi.advanceTimersByTimeAsync(RECHECK_MS)
  expect(connection.state.status).toBe('connected')
})

it('ignores an answer about a sign-in that is gone', async () => {
  let answer: (me: Me) => void = () => {}
  me.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
  const { connection } = await openSignedIn()
  expect(connection.state.status).toBe('connecting')
  await connection.signOut()
  answer(ME)
  await settle()
  expect(connection.state.status).toBe('signedOut')
})

it('checks a token that replaced another while the first was being checked', async () => {
  let answer: (error: Error) => void = () => {}
  me.mockReturnValueOnce(new Promise((_resolve, reject) => (answer = reject)))
  const { connection } = await openSignedIn()
  await storeToken('sdlc_pat_new')
  await settle()
  answer(refused())
  await settle()
  expect(me).toHaveBeenLastCalledWith('sdlc_pat_new')
  expect(connection.state.status).toBe('connected')
})

it('is silent once disposed', async () => {
  me.mockRejectedValue(unreachable())
  const { connection, seen } = await openSignedIn()
  connection.dispose()
  seen.length = 0
  await vi.advanceTimersByTimeAsync(10 * RECHECK_MS)
  expect(seen).toEqual([])
  expect(secrets.values.has(CREDENTIALS_KEY)).toBe(true)
})

describe('calling the platform', () => {
  it('uses the stored sign-in and passes the answer on', async () => {
    const { connection } = await openSignedIn()
    expect(await connection.call((client) => client.platform())).toEqual({ webUrl: WEB_URL })
  })

  it('asks for a new sign-in when the token no longer works, and only then', async () => {
    const { connection } = await openSignedIn()
    await expect(connection.call(() => Promise.reject(unreachable()))).rejects.toMatchObject({ failure: 'unreachable' })
    expect(connection.state.status).toBe('connected')
    await expect(connection.call(() => Promise.reject(refused()))).rejects.toMatchObject({ failure: 'refused' })
    expect(connection.state).toEqual({ status: 'refused', url: URL })
  })

  it('is refused when nobody is signed in', async () => {
    const { connection } = openWindow()
    await connection.reload()
    await expect(connection.call((client) => client.me())).rejects.toMatchObject({ failure: 'refused' })
    expect(connection.state.status).toBe('signedOut')
  })

  it('ignores a refusal of a sign-in that was replaced meanwhile', async () => {
    const { connection } = await openSignedIn()
    const call = connection.call(async () => {
      await connection.signIn(URL, 'sdlc_pat_new')
      throw refused()
    })
    await expect(call).rejects.toMatchObject({ failure: 'refused' })
    expect(connection.state.status).toBe('connected')
  })
})
