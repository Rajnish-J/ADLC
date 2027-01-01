// Web access of the assistants. Only organization admins see it. Changes need a sign-in to the web app, like the MCP
// servers.
import { UpdateWebAccessInputSchema } from '@adlc/contracts'
import type { FastifyInstance } from 'fastify'
import { sessionOnly } from '../auth/bearer.js'
import { parse } from '../errors.js'
import { callerOf } from '../users/routes.js'
import { getWebAccess, updateWebAccess, type WebAccessDeps } from './access.js'

export async function webRoutes(app: FastifyInstance, deps: WebAccessDeps): Promise<void> {
  const onRequest = sessionOnly('Sign in to the web app to change web access.')

  app.get('/web-access', (request) => getWebAccess(deps, request.me!))

  app.patch('/web-access', { onRequest }, (request) => {
    const input = parse(UpdateWebAccessInputSchema, request.body, 'Check the settings for the web.')
    return updateWebAccess(deps, callerOf(request), input)
  })
}
