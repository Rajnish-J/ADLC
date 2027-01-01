// GET /healthz: whether the API can reach what it depends on. It is open, so it never says why something is down.
import type { DependencyState, Health } from '@adlc/contracts'
import { sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import type { Db } from './db/client.js'

export const TIMEOUT_MS = 3_000

/** Each resolves when the dependency answers, and rejects when it does not. */
export interface HealthProbes {
  database: () => Promise<unknown>
  orchestrator: () => Promise<unknown>
  timeoutMs?: number
}

export function healthProbes(db: Pick<Db, 'execute'>, orchestratorUrl: string): HealthProbes {
  let query: Promise<unknown> | null = null
  return {
    // Checks share a query that has no answer yet, so that they do not use up the connections.
    database: () => (query ??= db.execute(sql`select 1`).finally(() => (query = null))),
    orchestrator: async () => {
      const response = await fetch(new URL('/health', orchestratorUrl), { signal: AbortSignal.timeout(TIMEOUT_MS) })
      await response.body?.cancel()
      if (!response.ok) throw new Error(`The orchestrator answered ${response.status}`)
    },
  }
}

/** Never fails, and never takes longer than the time it gets. */
export async function stateOf(probe: () => Promise<unknown>, timeoutMs: number): Promise<DependencyState> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<DependencyState>((resolve) => {
    timer = setTimeout(() => resolve('down'), timeoutMs)
  })
  const answer = probe().then(
    () => 'up' as const,
    () => 'down' as const,
  )
  try {
    return await Promise.race([answer, timeout])
  } finally {
    clearTimeout(timer)
  }
}

export async function checkHealth({ timeoutMs = TIMEOUT_MS, ...probes }: HealthProbes): Promise<Health> {
  const [database, orchestrator] = await Promise.all([
    stateOf(probes.database, timeoutMs),
    stateOf(probes.orchestrator, timeoutMs),
  ])
  const status = database === 'down' ? 'down' : orchestrator === 'down' ? 'degraded' : 'ok'
  return { status, database, orchestrator }
}

export async function healthRoutes(app: FastifyInstance, probes: HealthProbes): Promise<void> {
  // Monitors call it all the time, so it is not logged.
  app.get('/healthz', { logLevel: 'warn' }, async (_request, reply) => {
    const health = await checkHealth(probes)
    return reply.code(health.status === 'down' ? 503 : 200).send(health)
  })
}
