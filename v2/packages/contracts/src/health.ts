import { z } from 'zod'

export const DEPENDENCY_STATES = ['up', 'down'] as const
export const DependencyStateSchema = z.enum(DEPENDENCY_STATES)
export type DependencyState = z.infer<typeof DependencyStateSchema>

/** The answer of GET /healthz: 503 when the status is down, else 200. */
export const HealthSchema = z.object({
  /** Degraded: only the orchestrator is unreachable. Down: the database is, and nothing works without it. */
  status: z.enum(['ok', 'degraded', 'down']),
  database: DependencyStateSchema,
  orchestrator: DependencyStateSchema,
})
export type Health = z.infer<typeof HealthSchema>
