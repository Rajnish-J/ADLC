// Memory routes. The service checks permissions, not the routes.
import {
  CreateMemoryInputSchema,
  DecideMemoryInputSchema,
  MemoryListQuerySchema,
  MemorySearchQuerySchema,
  UpdateMemoryInputSchema,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { describeFailure, parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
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
}
