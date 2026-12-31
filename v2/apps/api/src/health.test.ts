import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { HealthSchema } from '@adlc/contracts'
import { afterEach, expect, it } from 'vitest'
import { buildApp } from './app.js'
import { healthProbes, type HealthProbes } from './health.js'

const up = async () => 'fine'
const down = async () => {
  throw new Error('password authentication failed for user adlc')
}
const never = () => new Promise(() => {})

let server: Server | undefined
afterEach(() => void server?.close())

async function healthz(health: HealthProbes) {
  const response = await buildApp(undefined, { health }).inject('/healthz')
  expect(response.body).not.toContain('password')
  return [response.statusCode, HealthSchema.strict().parse(response.json())]
}

it.each([
  [up, up, 200, { status: 'ok', database: 'up', orchestrator: 'up' }],
  [up, down, 200, { status: 'degraded', database: 'up', orchestrator: 'down' }],
  [down, up, 503, { status: 'down', database: 'down', orchestrator: 'up' }],
  [down, down, 503, { status: 'down', database: 'down', orchestrator: 'down' }],
])('reports what is reachable (case %#)', async (database, orchestrator, status, body) => {
  expect(await healthz({ database, orchestrator })).toEqual([status, body])
})

it('does not wait for a dependency that never answers', async () => {
  expect(await healthz({ database: never, orchestrator: never, timeoutMs: 20 })).toEqual([
    503,
    { status: 'down', database: 'down', orchestrator: 'down' },
  ])
})

it('asks the orchestrator, and shares a database check that is still running', async () => {
  let status = 200
  const paths: (string | undefined)[] = []
  server = createServer((request, response) => {
    paths.push(request.url)
    response.writeHead(status).end('{}')
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  let queries = 0
  const execute = (() => {
    queries += 1
    return never()
  }) as unknown as Parameters<typeof healthProbes>[0]['execute']
  const probes = healthProbes({ execute }, `http://127.0.0.1:${(server.address() as AddressInfo).port}`)

  await probes.orchestrator()
  status = 500
  await expect(probes.orchestrator()).rejects.toThrow()
  expect(paths).toEqual(['/health', '/health'])

  void probes.database()
  void probes.database()
  expect(queries).toBe(1)
})
