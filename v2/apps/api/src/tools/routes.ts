// The tools page. Everyone may look. Switches need a sign-in to the web app, like the MCP servers.
import { SwitchToolInputSchema } from '@adlc/contracts'
import type { FastifyInstance } from 'fastify'
import { sessionOnly } from '../auth/bearer.js'
import { parse } from '../errors.js'
import type { McpDeps } from '../mcp/servers.js'
import { callerOf } from '../users/routes.js'
import { listTools, switchTool } from './service.js'

export async function toolRoutes(app: FastifyInstance, deps: McpDeps): Promise<void> {
  const onRequest = sessionOnly('Sign in to the web app to switch tools on or off.')

  app.get('/tools', (request) => listTools(deps.db, request.me!))

  app.patch('/tools', { onRequest }, (request) =>
    switchTool(deps, callerOf(request), parse(SwitchToolInputSchema, request.body, 'Say what to switch.')),
  )
}
