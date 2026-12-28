// Organization routes. The service checks permissions, not the route. Changes need a sign-in to the web app, so that a
// leaked access token cannot make anyone an admin or open sign-up.
import { UpdateOrgMemberInputSchema, UpdateOrgSettingsInputSchema, UserSchema } from '@adlc/contracts'
import type { FastifyInstance, onRequestAsyncHookHandler } from 'fastify'
import type { RouteOptions } from '../app.js'
import { notFound, parse } from '../errors.js'
import { callerOf } from '../users/routes.js'
import { getOrgSettings, listOrgMembers, setOrgRole, updateOrgSettings } from './service.js'

const sessionOnly: onRequestAsyncHookHandler = async (request, reply) => {
  if (request.authMethod === 'session') return
  return reply
    .code(403)
    .send({ error: 'session_required', message: 'Sign in to the web app to manage the organization.' })
}

export async function orgRoutes(app: FastifyInstance, { db, orchestrator }: RouteOptions): Promise<void> {
  app.get('/org/members', (request) => listOrgMembers(db, request.me!))

  app.get('/org/settings', (request) => getOrgSettings(db, request.me!))

  app.patch('/org/settings', { onRequest: sessionOnly }, async (request) => {
    const input = parse(UpdateOrgSettingsInputSchema, request.body, 'Give a name or a list of domains.')
    return updateOrgSettings(db, callerOf(request), input)
  })

  app.patch<{ Params: { userId: string } }>('/org/members/:userId', { onRequest: sessionOnly }, async (request) => {
    const userId = UserSchema.shape.id.safeParse(request.params.userId)
    if (!userId.success) throw notFound('There is no such person.')
    const { orgRole } = parse(UpdateOrgMemberInputSchema, request.body, 'Give an organization role.')
    return setOrgRole(db, callerOf(request), userId.data, orgRole, orchestrator)
  })
}
