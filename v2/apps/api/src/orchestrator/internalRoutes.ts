// What the orchestrator tells the gateway. Only it may call these: they take the shared token instead of a user.
// They sit outside /api/v1, so the web app does not forward them.
import { hash, timingSafeEqual } from 'node:crypto'
import { RunChangedInputSchema, RunSchema } from '@adlc/contracts'
import type { FastifyInstance } from 'fastify'
import { eq } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { projects, runs } from '../db/schema.js'
import { announceDebug } from '../debug/announce.js'
import { notFound, parse } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { announceRun } from '../runs/announce.js'
import { notifyWaiting } from '../runs/waiting.js'
import { INTERNAL_TOKEN_HEADER } from './client.js'

export interface OrchestratorRouteOptions {
  db: Db
  bus: EventBus
  token: string
}

const digest = (value: string) => hash('sha256', value, 'buffer')

export async function orchestratorRoutes(app: FastifyInstance, { db, bus, token }: OrchestratorRouteOptions) {
  const expected = digest(token)
  app.addHook('onRequest', async (request, reply) => {
    const sent = request.headers[INTERNAL_TOKEN_HEADER]
    if (typeof sent !== 'string' || !timingSafeEqual(digest(sent), expected)) {
      return reply.code(401).send({ error: 'unauthorized', message: 'Only the orchestrator may call this.' })
    }
  })

  app.post<{ Params: { id: string } }>('/internal/runs/:id/changed', async (request, reply) => {
    const input = parse(RunChangedInputSchema, request.body)
    // Anything but a uuid would make the database fail.
    const id = RunSchema.shape.id.safeParse(request.params.id)
    const [found] = id.success
      ? await db
          .select({ project: projects })
          .from(runs)
          .innerJoin(projects, eq(projects.id, runs.projectId))
          .where(eq(runs.id, id.data))
      : []
    if (!found) throw notFound('There is no such run.')
    const { action, stepId, debugSessionId } = input
    if (debugSessionId) announceDebug(bus, found.project, { runId: id.data!, id: debugSessionId }, action, null)
    else {
      if (action === 'awaiting_approval') await notifyWaiting(db, found.project, id.data!)
      announceRun(bus, found.project, id.data!, action, null, stepId)
    }
    return reply.code(204).send()
  })
}
