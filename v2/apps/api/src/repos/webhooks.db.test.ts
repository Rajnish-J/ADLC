import { createHmac } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { buildApp } from '../app.js'
import { gitConnections, organizations, projectRepositories, repoSyncs } from '../db/schema.js'
import { FAILURE_LIMIT } from '../rateLimit.js'
import { GitHubClient } from './github.js'
import { RepoSyncRunner } from './jobs.js'
import { createTestRepository } from './testRepository.js'

const SECRET = 'webhook-secret'

let api: Awaited<ReturnType<typeof openTestApi>>
let runner: RepoSyncRunner
let remote: Awaited<ReturnType<typeof createTestRepository>>
let repositoryId: string

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

beforeAll(async () => {
  // Stops the clock of the limits, and no other: a slow computer must not give calls back during a test.
  vi.useFakeTimers({ toFake: ['performance'] })
  remote = await createTestRepository()
  await remote.commit({ 'README.md': 'hello\n' })
  api = await openTestApi({
    githubWebhookSecret: SECRET,
    trustedProxies: ['10.0.0.1'],
    repoSync: (db, bus) =>
      (runner = new RepoSyncRunner({
        db,
        bus,
        github: new GitHubClient(),
        cipher: null,
        remoteUrl: () => remote.url,
      })),
  })
})
afterAll(async () => {
  vi.useRealTimers()
  await api?.close()
  await remote?.remove()
})

beforeEach(async () => {
  await runner.idle()
  await api.db.delete(gitConnections)
  await api.reset()
  const { id: projectId } = await api.addProject('ONE')
  const [repository] = await api.db
    .insert(projectRepositories)
    .values({ projectId, owner: 'OctoCat', name: 'Hello' })
    .returning()
  repositoryId = repository!.id
})

function send(
  event: string,
  body: object,
  signature?: string | null,
  from: { remoteAddress?: string; forwardedFor?: string } = {},
) {
  const payload = JSON.stringify(body)
  const signed = `sha256=${createHmac('sha256', SECRET).update(payload).digest('hex')}`
  return api.app.inject({
    method: 'POST',
    url: '/webhooks/github',
    ...(from.remoteAddress ? { remoteAddress: from.remoteAddress } : {}),
    headers: {
      ...(from.forwardedFor ? { 'x-forwarded-for': from.forwardedFor } : {}),
      'content-type': 'application/json',
      'x-github-event': event,
      ...(signature === null ? {} : { 'x-hub-signature-256': signature ?? signed }),
    },
    payload,
  })
}

const syncs = () => api.db.select().from(repoSyncs)
const push = { repository: { name: 'hello', owner: { login: 'octocat' } } }

it('refuses a call without the right signature', async () => {
  for (const signature of [null, 'sha256=00', `sha256=${'0'.repeat(64)}`]) {
    expect((await send('push', push, signature)).statusCode).toBe(401)
  }
  expect(await syncs()).toEqual([])
})

it('syncs the repository a push is about', async () => {
  expect((await send('push', push)).statusCode).toBe(204)
  await runner.idle()
  expect(await syncs()).toMatchObject([{ repositoryId, trigger: 'commit', branch: null, status: 'succeeded' }])
})

it('ignores a repository nobody linked and events it does not handle', async () => {
  const other = { repository: { name: 'other', owner: { login: 'octocat' } } }
  expect((await send('push', other)).statusCode).toBe(204)
  expect((await send('ping', { zen: 'hi' })).statusCode).toBe(204)
  expect(await syncs()).toEqual([])
})

it('marks the connection revoked when the app is uninstalled', async () => {
  const [organization] = await api.db.select().from(organizations)
  const [connection] = await api.db
    .insert(gitConnections)
    .values({
      orgId: organization!.id,
      kind: 'app_installation',
      owner: 'octocat',
      name: 'octocat',
      accountType: 'organization',
      installationId: 42,
      repositorySelection: 'all',
    })
    .returning()
  const revokedAt = async () =>
    (await api.db.select().from(gitConnections).where(eq(gitConnections.id, connection!.id)))[0]!.revokedAt

  expect((await send('installation', { action: 'created', installation: { id: 42 } })).statusCode).toBe(204)
  expect(await revokedAt()).toBeNull()
  expect((await send('installation', { action: 'deleted', installation: { id: 42 } })).statusCode).toBe(204)
  expect(await revokedAt()).not.toBeNull()
  expect((await api.audit()).at(-1)!.action).toBe('git_connection.revoked')
})

it('refuses an address that keeps sending wrong signatures, and never counts the right ones', async () => {
  const ping = (signature: string | undefined, remoteAddress: string, forwardedFor?: string) =>
    send('ping', {}, signature, { remoteAddress, ...(forwardedFor ? { forwardedFor } : {}) })
  const statuses = async (count: number, call: () => ReturnType<typeof ping>) =>
    new Set((await Promise.all(Array.from({ length: count }, call))).map(({ statusCode }) => statusCode))

  expect(await statuses(FAILURE_LIMIT.max * 2, () => ping(undefined, '192.0.2.1'))).toEqual(new Set([204]))
  expect(await statuses(FAILURE_LIMIT.max, () => ping('wrong', '192.0.2.1'))).toEqual(new Set([401]))
  const refused = await ping(undefined, '192.0.2.1')
  expect([refused.statusCode, refused.json().error]).toEqual([429, 'rate_limited'])
  expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0)

  // Only a trusted proxy can say that a request comes from somewhere else.
  expect((await ping(undefined, '192.0.2.1', '198.51.100.7')).statusCode).toBe(429)
  expect((await ping(undefined, '10.0.0.1', '192.0.2.1')).statusCode).toBe(429)
  expect((await ping(undefined, '10.0.0.1', '198.51.100.7')).statusCode).toBe(204)
})

it('counts a body that is refused before its signature is read', async () => {
  const post = (type: string) =>
    api.app.inject({
      method: 'POST',
      url: '/webhooks/github',
      remoteAddress: '192.0.2.2',
      headers: { 'content-type': type },
      payload: 'x',
    })
  for (let i = 0; i < FAILURE_LIMIT.max; i++) expect((await post('text/plain')).statusCode).toBe(415)
  expect((await post('text/plain')).statusCode).toBe(429)
})

it('has no route without a secret', async () => {
  const app = buildApp(undefined, { repoSync: runner })
  const response = await app.inject({ method: 'POST', url: '/webhooks/github' })
  expect(response.statusCode).toBe(404)
})
