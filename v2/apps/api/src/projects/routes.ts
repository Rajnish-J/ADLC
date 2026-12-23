// Project routes. The service checks permissions, not the route.
import { UpdateProjectInputSchema } from '@adlc/contracts'
import type { FastifyInstance } from 'fastify'
import { requireUser } from '../auth/bearer.js'
import type { InternalAuthOptions } from '../auth/routes.js'
import { sendError } from '../errors.js'
import { getProject, updateProject } from './service.js'

export async function projectRoutes(app: FastifyInstance, options: InternalAuthOptions): Promise<void> {
  const { db } = options
  app.setErrorHandler(sendError)
  app.addHook('onRequest', requireUser(options))

  app.get<{ Params: { key: string } }>('/projects/:key', (request) => getProject(db, request.me!, request.params.key))

  app.patch<{ Params: { key: string } }>('/projects/:key', async (request, reply) => {
    const body = UpdateProjectInputSchema.safeParse(request.body)
    if (!body.success) {
      return reply
        .code(400)
        .send({ error: 'invalid_request', message: 'Give the project a valid name or description.' })
    }
    const caller = { me: request.me!, authMethod: request.authMethod!, client: request.auditClient! }
    return updateProject(db, caller, request.params.key, body.data)
  })
}
