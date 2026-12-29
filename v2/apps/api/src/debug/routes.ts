// Debug routes. The services check permissions, not the routes.
import {
  CloseDebugSessionInputSchema,
  DebugSessionListQuerySchema,
  EVIDENCE_BATCH_MAX_BYTES,
  RateDiagnosisInputSchema,
  StartDebugSessionInputSchema,
  TestReportSchema,
  TestSettingsSchema,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { describeFailure, parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import {
  changeSession,
  getEvidence,
  getSession,
  listFlakyTests,
  listSessions,
  similarFailures,
  startSession,
  type DebugDeps,
  type LearnOptions,
} from './service.js'
import { getTestSettings, updateTestSettings } from './settings.js'
import { addTestRun } from './testRuns.js'

type ProjectRoute = { Params: { key: string } }
type ItemRoute = { Params: { key: string; id: string } }

const callerOf = ({ me, authMethod, auditClient }: FastifyRequest): Caller => ({
  me: me!,
  authMethod: authMethod!,
  client: auditClient!,
})

const SESSIONS = '/projects/:key/debug/sessions'
const SESSION = `${SESSIONS}/:id`
const SETTINGS = '/projects/:key/test-settings'
const learnOptions = ({ log }: FastifyRequest): LearnOptions => ({
  onEmbedFailure: (error) => log.warn({ failure: describeFailure(error) }, 'Memory item saved without a vector'),
  onLearnFailure: (error) => log.error({ failure: describeFailure(error) }, 'A solved failure was not proposed'),
})
const EvidenceQuerySchema = z.object({ diagnosisId: z.uuid().optional() })

export async function debugRoutes(app: FastifyInstance, deps: DebugDeps): Promise<void> {
  const { db, bus } = deps

  app.post<ItemRoute>(
    '/projects/:key/runs/:id/test-runs',
    { bodyLimit: EVIDENCE_BATCH_MAX_BYTES, config: { limit: 'testRuns' } },
    (request) => {
      const report = parse(TestReportSchema, request.body, 'Send a test run, from the window that has the run.')
      return addTestRun(deps, callerOf(request), request.params.key, request.params.id, report)
    },
  )

  app.get<ProjectRoute>(SESSIONS, (request) => {
    const query = parse(DebugSessionListQuerySchema, request.query)
    return listSessions(db, request.me!, request.params.key, query)
  })

  app.post<ProjectRoute>(SESSIONS, { config: { limit: 'diagnosis' } }, async (request, reply) => {
    const input = parse(StartDebugSessionInputSchema, request.body, 'Say which run failed.')
    return reply.code(201).send(await startSession(deps, callerOf(request), request.params.key, input))
  })

  app.get<ItemRoute>(SESSION, (request) => getSession(db, request.me!, request.params.key, request.params.id))

  app.get<{ Params: ItemRoute['Params'] & { number: string } }>(`${SESSION}/evidence/:number`, (request) => {
    const { key, id, number } = request.params
    const { diagnosisId } = parse(EvidenceQuerySchema, request.query)
    return getEvidence(db, request.me!, key, id, number, diagnosisId)
  })

  app.post<ItemRoute>(`${SESSION}/diagnose`, { config: { limit: 'diagnosis' } }, (request) =>
    changeSession(deps, callerOf(request), request.params.key, request.params.id, { action: 'diagnose' }),
  )

  app.post<ItemRoute>(`${SESSION}/rating`, (request) => {
    const input = parse(RateDiagnosisInputSchema, request.body, 'Say whether the diagnosis was right.')
    return changeSession(deps, callerOf(request), request.params.key, request.params.id, { action: 'rating', input })
  })

  app.post<ItemRoute>(`${SESSION}/close`, (request) => {
    const input = parse(CloseDebugSessionInputSchema, request.body, 'Say whether it is resolved or dismissed.')
    const { key, id } = request.params
    return changeSession(deps, callerOf(request), key, id, { action: 'close', input }, learnOptions(request))
  })

  app.get<ItemRoute>(`${SESSION}/similar`, { config: { limit: 'memory' } }, (request) =>
    similarFailures(deps, request.me!, request.params.key, request.params.id, {
      onFallback: (error) => request.log.warn({ failure: describeFailure(error) }, 'Like failures were not looked for'),
    }),
  )

  app.get<ProjectRoute>('/projects/:key/debug/flaky-tests', (request) =>
    listFlakyTests(db, request.me!, request.params.key),
  )

  app.get<ProjectRoute>(SETTINGS, (request) => getTestSettings(db, request.me!, request.params.key))

  app.put<ProjectRoute>(SETTINGS, (request) => {
    const settings = parse(TestSettingsSchema, request.body, 'Check the test settings.')
    return updateTestSettings(db, bus, callerOf(request), request.params.key, settings)
  })
}
