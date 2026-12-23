// Routes about the signed-in person.
import type { FastifyInstance } from 'fastify'
import { requireUser } from '../auth/bearer.js'
import type { InternalAuthOptions } from '../auth/routes.js'

export async function userRoutes(app: FastifyInstance, options: InternalAuthOptions): Promise<void> {
  // A database error's message holds the query, so the caller never sees it.
  app.setErrorHandler((error, _request, reply) => {
    console.error('Request failed:', error instanceof Error ? error.name : 'unknown error')
    return reply.code(500).send({ error: 'internal_error', message: 'Something went wrong. Try again.' })
  })
  app.addHook('onRequest', requireUser(options))
  app.get('/me', async (request) => request.me)
}
