// Run routes. The service checks permissions, not the routes.
import {
  ApproveRunInputSchema,
  CancelRunInputSchema,
  ClaimRunInputSchema,
  EVIDENCE_BATCH_MAX_BYTES,
  EvidenceBatchSchema,
  MyRunListQuerySchema,
  NextAssignmentInputSchema,
  RateRunInputSchema,
  ReportChangesInputSchema,
  RetryRunInputSchema,
  RunListQuerySchema,
  StartRunInputSchema,
  SUBMIT_MAX_BYTES,
  SubmitAssignmentInputSchema,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import { addEvidence, deleteEvidence, EvidenceAnnouncer, saveChanges } from './evidence.js'
import { rateRun, unrateRun } from './feedback.js'
import {
  approveRun,
  cancelRun,
  claimRun,
  getRun,
  listMyRuns,
  listRuns,
  nextAssignment,
  retryRun,
  startRun,
  submitAssignment,
  type RunDeps,
} from './service.js'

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
  const announcer = new EvidenceAnnouncer(deps.bus)
  app.addHook('onClose', async () => announcer.stop())

  app.get('/me/runs', (request) => listMyRuns(deps.db, request.me!, parse(MyRunListQuerySchema, request.query)))

  app.get<ProjectRoute>(RUNS, (request) => {
    const query = parse(RunListQuerySchema, request.query)
    return listRuns(deps.db, request.me!, request.params.key, query)
  })

  app.post<ProjectRoute>(RUNS, { config: { limit: 'runs' } }, async (request, reply) => {
    const input = parse(StartRunInputSchema, request.body, 'Pick a workflow, a harness, and a story or a prompt.')
    return reply.code(201).send(await startRun(deps, callerOf(request), request.params.key, input))
  })

  app.get<RunRoute>(RUN, (request) => getRun(deps.db, request.me!, request.params.key, request.params.id))

  app.post<RunRoute>(`${RUN}/retry`, { config: { limit: 'runs' } }, async (request, reply) => {
    const input = parse(RetryRunInputSchema, request.body, 'Say which step to start at.')
    return reply.code(201).send(await retryRun(deps, callerOf(request), request.params.key, request.params.id, input))
  })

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

  app.put<RunRoute>(`${RUN}/feedback`, (request) => {
    const input = parse(RateRunInputSchema, request.body, 'Say whether the run was good: 1 or -1.')
    return rateRun(deps, callerOf(request), request.params.key, request.params.id, input)
  })

  app.delete<RunRoute>(`${RUN}/feedback`, async (request, reply) => {
    await unrateRun(deps, callerOf(request), request.params.key, request.params.id)
    return reply.code(204).send()
  })

  app.post<RunRoute>(`${RUN}/next`, (request) => {
    const input = parse(NextAssignmentInputSchema, request.body, 'Say which window and harness asks for a step.')
    return nextAssignment(deps, callerOf(request), request.params.key, request.params.id, input)
  })

  app.post<{ Params: RunRoute['Params'] & { assignmentId: string } }>(
    `${RUN}/assignments/:assignmentId/submit`,
    { bodyLimit: SUBMIT_MAX_BYTES },
    async (request, reply) => {
      const input = parse(SubmitAssignmentInputSchema, request.body, 'Send the result of the step.')
      const { key, id, assignmentId } = request.params
      await submitAssignment(deps, callerOf(request), key, id, assignmentId, input)
      return reply.code(204).send()
    },
  )

  app.post<RunRoute>(
    `${RUN}/evidence`,
    { bodyLimit: EVIDENCE_BATCH_MAX_BYTES, config: { limit: 'evidence' } },
    (request) => {
      const batch = parse(EvidenceBatchSchema, request.body, 'Send what happened, from the window that has the run.')
      return addEvidence(deps, announcer, callerOf(request), request.params.key, request.params.id, batch)
    },
  )

  app.post<RunRoute>(
    `${RUN}/changes`,
    { bodyLimit: EVIDENCE_BATCH_MAX_BYTES, config: { limit: 'evidence' } },
    async (request, reply) => {
      const report = parse(
        ReportChangesInputSchema,
        request.body,
        'Send what changed, from the window that has the run.',
      )
      await saveChanges(deps, announcer, callerOf(request), request.params.key, request.params.id, report)
      return reply.code(204).send()
    },
  )

  app.delete<RunRoute>(`${RUN}/evidence`, async (request, reply) => {
    await deleteEvidence(deps, callerOf(request), request.params.key, request.params.id)
    return reply.code(204).send()
  })
}
