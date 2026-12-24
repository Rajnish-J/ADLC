// Routes about the signed-in person.
import type { FastifyInstance } from 'fastify'

export async function userRoutes(app: FastifyInstance): Promise<void> {
  app.get('/me', async (request) => request.me)
}
