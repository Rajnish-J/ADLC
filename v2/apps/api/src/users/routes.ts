// Routes about the signed-in person.
import { UpdateMyProfileInputSchema } from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { RouteOptions } from '../app.js'
import { parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import { getMyProfile, updateMyProfile } from './service.js'

export const callerOf = ({ me, authMethod, auditClient }: FastifyRequest): Caller => ({
  me: me!,
  authMethod: authMethod!,
  client: auditClient!,
})

export async function userRoutes(app: FastifyInstance, { db }: RouteOptions): Promise<void> {
  app.get('/me', (request) => getMyProfile(db, request.me!))

  app.patch('/me', async (request) => {
    const input = parse(UpdateMyProfileInputSchema, request.body, 'Give a display name or preferences to change.')
    return updateMyProfile(db, callerOf(request), input)
  })
}
