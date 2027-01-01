// Routes for environments. The services check permissions, not the routes.
import {
  AddVariableInputSchema,
  ChangeVariableInputSchema,
  EnvironmentSettingsSchema,
  GetValuesInputSchema,
  ImportVariablesInputSchema,
  ReportCheckInputSchema,
  ReportEnvironmentInputSchema,
  RunEnvironmentSchema,
  StillRunningInputSchema,
  VariableNameSchema,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest, onRequestAsyncHookHandler } from 'fastify'
import { parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import type { CredentialCipher } from '../repos/cipher.js'
import type { RunDeps } from '../runs/service.js'
import { getDescription } from './description.js'
import { getMyComputers, reportCheck, reportEnvironment, reportStillRunning } from './service.js'
import { getEnvironmentSettings, updateEnvironmentSettings } from './settings.js'
import { addVariable, changeVariable, deleteVariable, getValues, importVariables, listVariables } from './variables.js'

type ProjectRoute = { Params: { key: string } }

const callerOf = ({ me, authMethod, auditClient }: FastifyRequest): Caller => ({
  me: me!,
  authMethod: authMethod!,
  client: auditClient!,
})

const BASE = '/projects/:key/environment'
type VariableRoute = { Params: { key: string; name: string } }

/** A session is the web app, where a value would be on a page. */
const extensionOnly: onRequestAsyncHookHandler = async (request, reply) => {
  if (request.auditClient === 'extension') return
  return reply.code(403).send({ error: 'extension_required', message: 'Only VS Code can get stored values.' })
}

export interface EnvironmentDeps extends RunDeps {
  cipher: CredentialCipher | null
}

export async function environmentRoutes(app: FastifyInstance, deps: EnvironmentDeps): Promise<void> {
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

  const VARIABLES = `${BASE}/variables`
  const nameOf = ({ params }: FastifyRequest<VariableRoute>) =>
    parse(VariableNameSchema, params.name, 'The name of the variable is not valid.')

  app.get<ProjectRoute>(VARIABLES, (request) => listVariables(deps, request.me!, request.params.key))

  app.post<ProjectRoute>(VARIABLES, async (request, reply) => {
    const input = parse(AddVariableInputSchema, request.body, 'Check the variable.')
    return reply.code(201).send(await addVariable(deps, callerOf(request), request.params.key, input))
  })

  app.post<ProjectRoute>(`${VARIABLES}/import`, async (request, reply) => {
    const input = parse(ImportVariablesInputSchema, request.body, 'Check the variables.')
    await importVariables(deps, callerOf(request), request.params.key, input)
    return reply.code(204).send()
  })

  app.post<ProjectRoute>(`${VARIABLES}/values`, { onRequest: extensionOnly }, async (request, reply) => {
    const input = parse(GetValuesInputSchema, request.body, 'Name the variables.')
    const values = await getValues(deps, callerOf(request), request.params.key, input)
    return reply.header('cache-control', 'no-store').send(values)
  })

  app.patch<VariableRoute>(`${VARIABLES}/:name`, (request) => {
    const input = parse(ChangeVariableInputSchema, request.body, 'Check the variable.')
    return changeVariable(deps, callerOf(request), request.params.key, nameOf(request), input)
  })

  app.delete<VariableRoute>(`${VARIABLES}/:name`, async (request, reply) => {
    await deleteVariable(deps, callerOf(request), request.params.key, nameOf(request))
    return reply.code(204).send()
  })

  app.put('/me/computers/running', async (request, reply) => {
    const input = parse(StillRunningInputSchema, request.body, 'Send what still runs on the computer, from VS Code.')
    await reportStillRunning(deps, callerOf(request), input)
    return reply.code(204).send()
  })
}
