// GET /platform: where the web app is. The VS Code extension knows only the address of the API.
// GET /platform/status: what is set up, for organization admins.
import type { Platform } from '@adlc/contracts'
import type { FastifyInstance } from 'fastify'
import { platformStatus, type StatusDeps } from './status.js'

export async function platformRoutes(app: FastifyInstance, deps: StatusDeps & { issuer: string }): Promise<void> {
  app.get('/platform', async (): Promise<Platform> => ({ webUrl: deps.issuer }))

  // Each call asks GitHub and the AI provider.
  app.get('/platform/status', { config: { limit: 'git' } }, (request) => platformStatus(deps, request.me!))
}
