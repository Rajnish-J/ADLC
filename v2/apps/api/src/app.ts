import Fastify, { type FastifyInstance } from 'fastify'

/** Builds the API without starting it. The gateway skeleton task (#19) adds middleware and routes. */
export function buildApp(): FastifyInstance {
  const app = Fastify({ logger: false })
  app.get('/health', async () => ({ status: 'ok', service: 'adlc-api' }))
  return app
}
