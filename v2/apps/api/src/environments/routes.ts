// Routes for environments. The services check permissions, not the routes.
import {
  EnvironmentSettingsSchema,
  ReportCheckInputSchema,
  ReportEnvironmentInputSchema,
  RunEnvironmentSchema,
  StillRunningInputSchema,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import type { RunDeps } from '../runs/service.js'
import { getDescription } from './description.js'
import { getMyComputers, reportCheck, reportEnvironment, reportStillRunning } from './service.js'
import { getEnvironmentSettings, updateEnvironmentSettings } from './settings.js'

type ProjectRoute = { Params: { key: string } }

const callerOf = ({ me, authMethod, auditClient }: FastifyRequest): Caller => ({
  me: me!,
  authMethod: authMethod!,
  client: auditClient!,
})

const BASE = '/projects/:key/environment'

export async function environmentRoutes(app: FastifyInstance, deps: RunDeps): Promise<void> {
  const { db } = deps

  app.get<ProjectRoute>(`${BASE}/description`, (request) => getDescription(db, request.me!, request.params.key))

  app.get<ProjectRoute>(`${BASE}/settings`, (request) => getEnvironmentSettings(db, request.me!, request.params.key))

  app.put<ProjectRoute>(`${BASE}/settings`, (request) => {
    const settings = parse(EnvironmentSettingsSchema, request.body, 'Check the settings of the environments.')
    return updateEnvironmentSettings(deps, callerOf(request), request.params.key, settings)
  })

  app.get<ProjectRoute>(`${BASE}/computers`, (request) => getMyComputers(db, request.me!, request.params.key))

  app.post<ProjectRoute>(`${BASE}/checks`, async (request, reply) => {
    const input = parse(ReportCheckInputSchema, request.body, 'Send what the check found, from VS Code.')
    return reply.code(201).send(await reportCheck(deps, callerOf(request), request.params.key, input))
  })

  app.put<{ Params: { key: string; id: string } }>(`${BASE}/running/:id`, (request) => {
    const id = parse(RunEnvironmentSchema.shape.id, request.params.id, 'The id of the environment is not valid.')
    const input = parse(ReportEnvironmentInputSchema, request.body, 'Send how the environment is, from VS Code.')
    return reportEnvironment(deps, callerOf(request), request.params.key, id, input)
  })

  app.put('/me/computers/running', async (request, reply) => {
    const input = parse(StillRunningInputSchema, request.body, 'Send what still runs on the computer, from VS Code.')
    await reportStillRunning(deps, callerOf(request), input)
    return reply.code(204).send()
  })
}
