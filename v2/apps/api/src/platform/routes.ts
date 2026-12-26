// GET /platform: where the web app is. The VS Code extension knows only the address of the API.
import type { Platform } from '@adlc/contracts'
import type { FastifyInstance } from 'fastify'
import type { RouteOptions } from '../app.js'

export async function platformRoutes(app: FastifyInstance, { issuer }: Pick<RouteOptions, 'issuer'>): Promise<void> {
  app.get('/platform', async (): Promise<Platform> => ({ webUrl: issuer }))
}
