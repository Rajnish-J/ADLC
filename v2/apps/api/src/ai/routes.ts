// The models people can pick, and the providers behind them. Providers are for organization admins: the service checks
// that, and changes need a sign-in to the web app, so that a leaked access token cannot send conversations elsewhere.
import {
  AiProviderSchema,
  CreateAiProviderInputSchema,
  UpdateAiProviderInputSchema,
  type AiModels,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { sessionOnly } from '../auth/bearer.js'
import { notFound, parse } from '../errors.js'
import { callerOf } from '../users/routes.js'
import type { ModelSource } from './models.js'
import {
  createProvider,
  deleteProvider,
  listProviders,
  testProvider,
  updateProvider,
  type ProviderDeps,
} from './providers.js'

type IdRoute = { Params: { id: string } }

/** Anything but a uuid would make the database fail. */
function idOf(request: FastifyRequest<IdRoute>): string {
  const id = AiProviderSchema.shape.id.safeParse(request.params.id)
  if (!id.success) throw notFound('There is no such provider.')
  return id.data
}

export async function aiRoutes(
  app: FastifyInstance,
  { models, providers }: { models: ModelSource; providers: ProviderDeps },
): Promise<void> {
  const onRequest = sessionOnly('Sign in to the web app to change AI providers.')

  app.get('/ai/models', (request): Promise<AiModels> => models.list(request.me!.organization.id, request.log))

  app.get('/ai/providers', (request) => listProviders(providers, request.me!, models.fallback?.chatModel ?? null))

  app.post('/ai/providers', { onRequest }, async (request, reply) => {
    const input = parse(CreateAiProviderInputSchema, request.body, 'Check the details of the provider.')
    return reply.code(201).send(await createProvider(providers, callerOf(request), input))
  })

  app.patch<IdRoute>('/ai/providers/:id', { onRequest }, async (request) => {
    const input = parse(UpdateAiProviderInputSchema, request.body, 'Check the details of the provider.')
    return updateProvider(providers, callerOf(request), idOf(request), input)
  })

  app.delete<IdRoute>('/ai/providers/:id', { onRequest }, async (request, reply) => {
    await deleteProvider(providers, callerOf(request), idOf(request))
    return reply.code(204).send()
  })

  app.post<IdRoute>('/ai/providers/:id/test', { onRequest }, (request) =>
    testProvider(providers, callerOf(request), idOf(request)),
  )
}
