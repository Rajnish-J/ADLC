// The VS Code windows of the caller. The orchestrator keeps them: a run starts only if an online one has its harnesses.
import { HarnessWindowInputSchema, RunClientIdSchema } from '@adlc/contracts'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../db/client.js'
import { touchComputer } from '../environments/computers.js'
import { parse } from '../errors.js'
import { orchestratorUnavailable, type OrchestratorClient } from '../orchestrator/client.js'

type WindowRoute = { Params: { clientId: string } }

const WINDOW = '/harness-windows/:clientId'

export async function harnessRoutes(
  app: FastifyInstance,
  { db, orchestrator }: { db: Db; orchestrator: OrchestratorClient | null },
): Promise<void> {
  const required = () => {
    if (!orchestrator) throw orchestratorUnavailable()
    return orchestrator
  }
  const clientIdOf = (value: string) => parse(RunClientIdSchema, value, 'The id of the window is not valid.')

  app.put<WindowRoute>(WINDOW, async (request, reply) => {
    const { computer, ...input } = parse(HarnessWindowInputSchema, request.body, 'Say which harnesses this window has.')
    if (computer) await touchComputer(db, request.me!.user.id, computer)
    await required().windowOpen(request.me!.user.id, clientIdOf(request.params.clientId), input)
    return reply.code(204).send()
  })

  app.delete<WindowRoute>(WINDOW, async (request, reply) => {
    await required().windowClosed(request.me!.user.id, clientIdOf(request.params.clientId))
    return reply.code(204).send()
  })
}
