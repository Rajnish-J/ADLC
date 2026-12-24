import Fastify, { type FastifyInstance } from 'fastify'
import { auditRoutes } from './audit/routes.js'
import { devAuthRoutes } from './auth/devRoutes.js'
import { internalAuthRoutes, type InternalAuthOptions } from './auth/routes.js'
import { tokenRoutes } from './auth/tokenRoutes.js'
import { projectRoutes } from './projects/routes.js'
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
    app.register(tokenRoutes, auth)
    app.register(projectRoutes, auth)
    app.register(auditRoutes, auth)
    if (auth.devSignIn) app.register(devAuthRoutes, auth)
  }
  return app
}
