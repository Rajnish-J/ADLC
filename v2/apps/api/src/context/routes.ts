// Context routes: the code index, the search and the context packages. The services check permissions, not the routes.
import {
  CodeNeighboursQuerySchema,
  CodeSearchQuerySchema,
  ContextChoiceListQuerySchema,
  ContextSettingsSchema,
  MakeContextInputSchema,
  SetContextChoiceInputSchema,
  StepContextInputSchema,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { describeFailure, parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import type { PackageOptions } from './packages.js'
import {
  getContextSettings,
  getContextStatus,
  getNeighbours,
  getPackage,
  getQuality,
  listChoices,
  rebuildIndex,
  searchCode,
  setChoice,
  tryPackage,
  updateContextSettings,
  type ContextDeps,
} from './service.js'
import { packageForStep } from './steps.js'

type ProjectRoute = { Params: { key: string } }
type ItemRoute = { Params: { key: string; id: string } }

const callerOf = ({ me, authMethod, auditClient }: FastifyRequest): Caller => ({
  me: me!,
  authMethod: authMethod!,
  client: auditClient!,
})

const CONTEXT = '/projects/:key/context'
const SEARCHES = { config: { limit: 'context' } } as const
const optionsOf = ({ log }: FastifyRequest): PackageOptions => ({
  onFallback: (error) => log.warn({ failure: describeFailure(error) }, 'Code was searched without its meaning'),
})

export async function contextRoutes(app: FastifyInstance, deps: ContextDeps): Promise<void> {
  const { db } = deps

  app.get<ProjectRoute>(CONTEXT, (request) => getContextStatus(deps, request.me!, request.params.key))

  app.get<ProjectRoute>(`${CONTEXT}/search`, SEARCHES, (request) => {
    const query = parse(CodeSearchQuerySchema, request.query, 'Say what to look for.')
    return searchCode(deps, request.me!, request.params.key, query, optionsOf(request))
  })

  app.get<ProjectRoute>(`${CONTEXT}/neighbours`, SEARCHES, (request) => {
    const query = parse(CodeNeighboursQuerySchema, request.query, 'Say which file.')
    return getNeighbours(deps, request.me!, request.params.key, query)
  })

  app.post<ProjectRoute>(`${CONTEXT}/packages`, SEARCHES, async (request, reply) => {
    const input = parse(MakeContextInputSchema, request.body, 'Describe the task.')
    return reply.code(201).send(await tryPackage(deps, request.me!, request.params.key, input, optionsOf(request)))
  })

  app.get<ItemRoute>(`${CONTEXT}/packages/:id`, (request) =>
    getPackage(db, request.me!, request.params.key, request.params.id),
  )

  app.post<ItemRoute>('/projects/:key/runs/:id/context', SEARCHES, async (request, reply) => {
    const input = parse(StepContextInputSchema, request.body, 'Say which step it is for.')
    const { key, id } = request.params
    return reply.code(201).send(await packageForStep(deps, callerOf(request), key, id, input, optionsOf(request)))
  })

  app.get<ProjectRoute>(`${CONTEXT}/quality`, (request) => getQuality(db, request.me!, request.params.key))

  app.get<ProjectRoute>(`${CONTEXT}/choices`, (request) => {
    const { storyId } = parse(ContextChoiceListQuerySchema, request.query, 'Say which story.')
    return listChoices(db, request.me!, request.params.key, storyId)
  })

  app.put<ProjectRoute>(`${CONTEXT}/choices`, (request) => {
    const input = parse(SetContextChoiceInputSchema, request.body, 'Say what to pin or to leave out.')
    return setChoice(db, callerOf(request), request.params.key, input)
  })

  app.get<ProjectRoute>(`${CONTEXT}/settings`, (request) => getContextSettings(db, request.me!, request.params.key))

  app.put<ProjectRoute>(`${CONTEXT}/settings`, (request) => {
    const settings = parse(ContextSettingsSchema, request.body, 'Check the context settings.')
    return updateContextSettings(deps, callerOf(request), request.params.key, settings)
  })

  app.post<ProjectRoute>(`${CONTEXT}/rebuild`, { config: { limit: 'sync' } }, async (request, reply) =>
    reply.code(202).send(await rebuildIndex(deps, callerOf(request), request.params.key)),
  )
}
