// Project routes. The service checks permissions, not the route.
import { UpdateProjectInputSchema } from '@adlc/contracts'
import type { FastifyInstance } from 'fastify'
import type { RouteOptions } from '../app.js'
import { parse } from '../errors.js'
import { getProject, updateProject } from './service.js'

export async function projectRoutes(app: FastifyInstance, { db, bus }: RouteOptions): Promise<void> {
  app.get<{ Params: { key: string } }>('/projects/:key', (request) => getProject(db, request.me!, request.params.key))

  app.patch<{ Params: { key: string } }>('/projects/:key', async (request) => {
    const input = parse(UpdateProjectInputSchema, request.body, 'Give the project a valid name or description.')
    const caller = { me: request.me!, authMethod: request.authMethod!, client: request.auditClient! }
    return updateProject(db, caller, request.params.key, input, bus)
  })
}
