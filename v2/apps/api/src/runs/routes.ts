// Run routes. The service checks permissions, not the routes.
import {
  ApproveRunInputSchema,
  CancelRunInputSchema,
  ClaimRunInputSchema,
  RunListQuerySchema,
  StartRunInputSchema,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import { approveRun, cancelRun, claimRun, getRun, listRuns, startRun, type RunDeps } from './service.js'

type ProjectRoute = { Params: { key: string } }
type RunRoute = { Params: { key: string; id: string } }

const callerOf = ({ me, authMethod, auditClient }: FastifyRequest): Caller => ({
  me: me!,
  authMethod: authMethod!,
  client: auditClient!,
})

const RUNS = '/projects/:key/runs'
const RUN = `${RUNS}/:id`

export async function runRoutes(app: FastifyInstance, deps: RunDeps): Promise<void> {
  app.get<ProjectRoute>(RUNS, (request) => {
    const query = parse(RunListQuerySchema, request.query)
    return listRuns(deps.db, request.me!, request.params.key, query)
  })

  app.post<ProjectRoute>(RUNS, async (request, reply) => {
    const input = parse(StartRunInputSchema, request.body, 'Pick a workflow, a harness, and a story or a prompt.')
    return reply.code(201).send(await startRun(deps, callerOf(request), request.params.key, input))
  })

  app.get<RunRoute>(RUN, (request) => getRun(deps.db, request.me!, request.params.key, request.params.id))

  app.post<RunRoute>(`${RUN}/claim`, (request) => {
    const input = parse(ClaimRunInputSchema, request.body, 'Say which VS Code window takes the run.')
    return claimRun(deps, callerOf(request), request.params.key, request.params.id, input)
  })

  app.post<RunRoute>(`${RUN}/cancel`, (request) => {
    const input = parse(CancelRunInputSchema, request.body ?? {})
    return cancelRun(deps, callerOf(request), request.params.key, request.params.id, input)
  })

  app.post<RunRoute>(`${RUN}/approval`, (request) => {
    const input = parse(ApproveRunInputSchema, request.body, 'Say which step you decide, and whether you approve it.')
    return approveRun(deps, callerOf(request), request.params.key, request.params.id, input)
  })
}
