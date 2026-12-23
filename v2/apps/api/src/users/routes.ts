// Routes about the signed-in person.
import type { FastifyInstance } from 'fastify'
import { requireUser } from '../auth/bearer.js'
import type { InternalAuthOptions } from '../auth/routes.js'
import { sendError } from '../errors.js'

export async function userRoutes(app: FastifyInstance, options: InternalAuthOptions): Promise<void> {
  app.setErrorHandler(sendError)
  app.addHook('onRequest', requireUser(options))
  app.get('/me', async (request) => request.me)
}
