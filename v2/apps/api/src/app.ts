import Fastify, { type FastifyInstance } from 'fastify'
import { internalAuthRoutes, type InternalAuthOptions } from './auth/routes.js'
import { userRoutes } from './users/routes.js'

/**
 * Builds the API without starting it. Without `auth` there are no sign-in routes and no routes for signed-in people.
 * The gateway skeleton task (#19) adds middleware and routes.
 */
export function buildApp(auth?: InternalAuthOptions): FastifyInstance {
  const app = Fastify({ logger: false })
  app.get('/health', async () => ({ status: 'ok', service: 'adlc-api' }))
  if (auth) {
    app.register(internalAuthRoutes, auth)
    app.register(userRoutes, auth)
  }
  return app
}
