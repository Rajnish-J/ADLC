import type { Me } from '@adlc/contracts'
import Fastify from 'fastify'
import { afterEach, expect, it, vi } from 'vitest'
import { buildApp } from './app.js'
import type { Db } from './db/client.js'
import { sendError } from './errors.js'
import {
  addressKey,
  FailureLimiter,
  FAILURE_LIMIT,
  limitUser,
  RateLimiter,
  ROUTE_LIMITS,
  USER_LIMIT,
} from './rateLimit.js'

afterEach(() => vi.useRealTimers())

function limiterAt(max: number, seconds: number) {
  const clock = { now: 5_000 }
  return { clock, limiter: new RateLimiter({ max, seconds }, () => clock.now) }
}

it('allows a burst, then gives the calls back evenly', () => {
  const { clock, limiter } = limiterAt(3, 60)
  for (let i = 0; i < 3; i++) limiter.take('ada')
  expect(limiter.wait('ada')).toBe(20_000)
  expect(() => limiter.take('ada')).toThrow(expect.objectContaining({ statusCode: 429, retryAfterSeconds: 20 }))

  clock.now += 19_500
  // Rounded up: a client that waits as long as it is told gets through.
  expect(() => limiter.take('ada')).toThrow(expect.objectContaining({ retryAfterSeconds: 1 }))
  clock.now += 500
  limiter.take('ada')
  expect(limiter.wait('ada')).toBe(20_000)

  clock.now += 60_000
  for (let i = 0; i < 3; i++) limiter.take('ada')
  expect(limiter.wait('ada')).toBe(20_000)
})

it('counts each key on its own, and refused calls not at all', () => {
  const { limiter } = limiterAt(1, 10)
  limiter.take('ada')
  for (let i = 0; i < 5; i++) expect(() => limiter.take('ada')).toThrow()
  expect(limiter.wait('ada')).toBe(10_000)
  expect(limiter.wait('bob')).toBe(0)
})

it('does not make the wait longer for calls that were under way together', () => {
  const { limiter } = limiterAt(2, 10)
  for (let i = 0; i < 100; i++) limiter.count('ada')
  expect(limiter.wait('ada')).toBe(5_000)
})

it('forgets the keys that have all their calls back', () => {
  const { clock, limiter } = limiterAt(2, 10)
  for (let i = 0; i < 50; i++) limiter.count(`old ${i}`)
  clock.now += 10_000
  limiter.count('new')
  expect(limiter.size).toBe(1)
})

it.each([
  ['192.0.2.1', '192.0.2.1'],
  ['::ffff:192.0.2.1', '192.0.2.1'],
  ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
  ['2001:0DB8:0001:0002::9', '2001:db8:1:2::/64'],
  ['2001:db8::1', '2001:db8:0:0::/64'],
  ['::1', '0:0:0:0::/64'],
  ['', ''],
])('counts the address %s as %s', (address, key) => {
  expect(addressKey(address)).toBe(key)
})

it('counts a failure for the address even after the sender hung up', () => {
  const failures = new FailureLimiter()
  const request = { ip: '192.0.2.1' }
  const count = failures.check(request)
  request.ip = undefined as never
  for (let i = 0; i < FAILURE_LIMIT.max; i++) count()
  expect(() => failures.check(request)).not.toThrow()
  expect(() => failures.check({ ip: '192.0.2.1' })).toThrow()
})

it('answers 429 with Retry-After', async () => {
  const { limiter } = limiterAt(1, 1)
  const app = Fastify()
  app.setErrorHandler(sendError)
  app.get('/', async () => limiter.take('ada'))
  await app.inject('/')
  const response = await app.inject('/')
  expect([response.statusCode, response.headers['retry-after']]).toEqual([429, '1'])
  expect(response.json()).toEqual({ error: 'rate_limited', message: 'Too many requests. Try again in 1 second.' })
})

it('limits a person on all routes together, and more on some', async () => {
  vi.useFakeTimers({ toFake: ['performance'] })
  const app = Fastify()
  app.setErrorHandler(sendError)
  app.addHook('onRequest', async (request) => {
    request.me = { user: { id: String(request.headers.user) } } as Me
  })
  app.addHook('onRequest', limitUser())
  app.get('/cheap', async () => 'ok')
  app.get('/chat', { config: { limit: 'chat' } }, async () => 'ok')
  const get = async (url: string, user: string) => {
    const { statusCode, headers } = await app.inject({ url, headers: { user } })
    return [statusCode, headers['retry-after']]
  }

  const { max } = ROUTE_LIMITS.chat
  for (let i = 0; i < max; i++) expect(await get('/chat', 'ada')).toEqual([200, undefined])
  expect(await get('/chat', 'ada')).toEqual([429, '20'])
  // The refused one counted for all routes together, as the others did.
  for (let i = max + 1; i < USER_LIMIT.max; i++) expect(await get('/cheap', 'ada')).toEqual([200, undefined])
  expect(await get('/cheap', 'ada')).toEqual([429, '1'])
  expect(await get('/chat', 'bob')).toEqual([200, undefined])
})

// A new route that costs something belongs on this list.
it('limits the expensive routes', async () => {
  // No route is called, so nothing asks the database.
  const app = buildApp({ db: {} as Db, publicKeys: [], issuer: 'http://localhost:3000' })
  const limited: string[] = []
  app.addHook('onRoute', ({ method, url, config }) => {
    if (config?.limit && method !== 'HEAD') limited.push(`${config.limit}: ${String(method)} ${url}`)
  })
  await app.ready()
  const REPOSITORY = '/api/v1/projects/:key/repository'
  expect(limited.sort()).toEqual([
    'chat: POST /api/v1/chat/sessions/:id/approvals',
    'chat: POST /api/v1/chat/sessions/:id/turns',
    'codingAgent: POST /api/v1/projects/:key/coding-agent/answers',
    'codingAgent: POST /api/v1/projects/:key/coding-agent/tools/call',
    'context: GET /api/v1/projects/:key/context/neighbours',
    'context: GET /api/v1/projects/:key/context/search',
    'context: POST /api/v1/projects/:key/context/packages',
    'context: POST /api/v1/projects/:key/runs/:id/context',
    'diagnosis: POST /api/v1/projects/:key/debug/sessions',
    'diagnosis: POST /api/v1/projects/:key/debug/sessions/:id/diagnose',
    'diagnosis: POST /api/v1/projects/:key/delivery/ci-runs/:id/debug',
    'diagnosis: POST /api/v1/projects/:key/runs/:id/recording/summary',
    'evidence: POST /api/v1/projects/:key/runs/:id/changes',
    'evidence: POST /api/v1/projects/:key/runs/:id/evidence',
    'git: GET /api/v1/platform/status',
    `git: GET ${REPOSITORY}/archive`,
    `git: GET ${REPOSITORY}/choices/branches`,
    'git: POST /api/v1/git-connections',
    'git: POST /api/v1/projects/:key/catalog/sync',
    `git: POST ${REPOSITORY}/branches`,
    `git: POST ${REPOSITORY}/branches/index`,
    `git: POST ${REPOSITORY}/commits`,
    `git: POST ${REPOSITORY}/pull-requests`,
    `git: POST ${REPOSITORY}/pull-requests/:number/merge`,
    'git: PUT /api/v1/me/github-authorization/token',
    'memory: GET /api/v1/projects/:key/debug/sessions/:id/similar',
    'memory: GET /api/v1/projects/:key/memory/search',
    'memory: PATCH /api/v1/me/memory/:id',
    'memory: PATCH /api/v1/projects/:key/memory/:id',
    'memory: POST /api/v1/me/memory',
    'memory: POST /api/v1/projects/:key/memory',
    'runs: POST /api/v1/projects/:key/quality/benchmarks/:id/tries/:tryId/finish',
    'runs: POST /api/v1/projects/:key/quality/benchmarks/:id/tries/:tryId/start',
    'runs: POST /api/v1/projects/:key/runs',
    'runs: POST /api/v1/projects/:key/runs/:id/retry',
    'sync: POST /api/v1/projects/:key/context/rebuild',
    `sync: POST ${REPOSITORY}`,
    `sync: POST ${REPOSITORY}/sync`,
    'testRuns: POST /api/v1/projects/:key/runs/:id/test-runs',
  ])
  await app.close()
})
