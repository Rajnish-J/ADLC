// Memory routes. The service checks permissions, not the routes.
import {
  CreateMemoryInputSchema,
  CreatePersonalMemoryInputSchema,
  DecideMemoryInputSchema,
  MemoryInsightsQuerySchema,
  MemoryListQuerySchema,
  MemoryPreviewQuerySchema,
  MemorySearchQuerySchema,
  PersonalMemorySchema,
  UpdateMemoryInputSchema,
  UpdatePersonalMemoryInputSchema,
  type PersonalMemoryList,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { describeFailure, notFound, parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import { memoryInsights, previewMemory } from './insights.js'
import { addPersonalMemory, deletePersonalMemory, listPersonalMemory, updatePersonalMemory } from './personal.js'
import {
  archiveMemory,
  createMemory,
  decideMemory,
  listProjectMemory,
  searchProjectMemory,
  updateMemory,
  type EmbedOptions,
  type MemoryDeps,
} from './service.js'

type ProjectRoute = { Params: { key: string } }
type ItemRoute = { Params: { key: string; id: string } }

const callerOf = ({ me, authMethod, auditClient }: FastifyRequest): Caller => ({
  me: me!,
  authMethod: authMethod!,
  client: auditClient!,
})

const embedOptions = ({ log }: FastifyRequest): EmbedOptions => ({
  onEmbedFailure: (error) => log.warn({ failure: describeFailure(error) }, 'Memory item saved without a vector'),
})

const MEMORY = '/projects/:key/memory'
const MINE = '/me/memory'

/** Anything but a uuid would make the database fail. */
function idOf({ params }: FastifyRequest<{ Params: { id: string } }>): string {
  const id = PersonalMemorySchema.shape.id.safeParse(params.id)
  if (!id.success) throw notFound('There is no such memory item.')
  return id.data
}

export async function memoryRoutes(app: FastifyInstance, deps: MemoryDeps): Promise<void> {
  app.get<ProjectRoute>(MEMORY, (request) => {
    const filter = parse(MemoryListQuerySchema, request.query)
    return listProjectMemory(deps.db, request.me!, request.params.key, filter)
  })

  app.get<ProjectRoute>(`${MEMORY}/search`, { config: { limit: 'memory' } }, (request) => {
    const query = parse(MemorySearchQuerySchema, request.query, 'Say what to search for.')
    return searchProjectMemory(deps.db, deps.ai, request.me!, request.params.key, query, {
      onFallback: (error) =>
        request.log.warn({ failure: describeFailure(error) }, 'Memory search fell back to keywords'),
    })
  })

  app.get<ProjectRoute>(`${MEMORY}/insights`, (request) => {
    const query = parse(MemoryInsightsQuerySchema, request.query)
    return memoryInsights(deps.db, request.me!, request.params.key, query)
  })

  app.get<ProjectRoute>(`${MEMORY}/preview`, (request) => {
    const { chat } = parse(MemoryPreviewQuerySchema, request.query)
    return previewMemory(deps.db, request.me!, request.params.key, chat)
  })

  app.post<ProjectRoute>(MEMORY, { config: { limit: 'memory' } }, async (request, reply) => {
    const input = parse(CreateMemoryInputSchema, request.body, 'Give the item a title, and valid details.')
    const item = await createMemory(deps, callerOf(request), request.params.key, input, embedOptions(request))
    return reply.code(201).send(item)
  })

  app.patch<ItemRoute>(`${MEMORY}/:id`, { config: { limit: 'memory' } }, (request) => {
    const input = parse(UpdateMemoryInputSchema, request.body, 'Say what to change on the item.')
    const { key, id } = request.params
    return updateMemory(deps, callerOf(request), key, id, input, embedOptions(request))
  })

  app.post<ItemRoute>(`${MEMORY}/:id/decision`, (request) => {
    const input = parse(DecideMemoryInputSchema, request.body, 'Say whether to accept the item.')
    return decideMemory(deps, callerOf(request), request.params.key, request.params.id, input)
  })

  app.post<ItemRoute>(`${MEMORY}/:id/archive`, (request) =>
    archiveMemory(deps, callerOf(request), request.params.key, request.params.id),
  )

  // What assistants remember for the caller. There is no route to that of anyone else, for no role.
  app.get(MINE, async (request): Promise<PersonalMemoryList> => ({
    items: await listPersonalMemory(deps.db, request.me!),
  }))

  app.post(MINE, { config: { limit: 'memory' } }, async (request, reply) => {
    const input = parse(CreatePersonalMemoryInputSchema, request.body, 'Write what to remember.')
    const { item, isNew } = await addPersonalMemory(deps.db, request.me!, { level: 'personal', ...input })
    return reply.code(isNew ? 201 : 200).send(item)
  })

  app.patch<{ Params: { id: string } }>(`${MINE}/:id`, { config: { limit: 'memory' } }, (request) => {
    const input = parse(UpdatePersonalMemoryInputSchema, request.body, 'Say what to change on the item.')
    return updatePersonalMemory(deps.db, request.me!, idOf(request), input)
  })

  app.delete<{ Params: { id: string } }>(`${MINE}/:id`, async (request, reply) => {
    await deletePersonalMemory(deps.db, request.me!, idOf(request))
    return reply.code(204).send()
  })
}
