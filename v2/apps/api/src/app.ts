import Fastify, { type FastifyInstance } from 'fastify'
import { internalAuthRoutes, type InternalAuthOptions } from './auth/routes.js'

/**
 * Builds the API without starting it. Without `auth` there are no sign-in routes.
 * The gateway skeleton task (#19) adds middleware and routes.
 */
export function buildApp(auth?: InternalAuthOptions): FastifyInstance {
  const app = Fastify({ logger: false })
  app.get('/health', async () => ({ status: 'ok', service: 'adlc-api' }))
  if (auth) app.register(internalAuthRoutes, auth)
  return app
}
