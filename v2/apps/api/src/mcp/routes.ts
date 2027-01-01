// The MCP servers that ADLC connects to. The service checks who may change them. Changes need a sign-in to the web app,
// so that a leaked access token cannot bring in a server that reads along.
import { CreateMcpServerInputSchema, McpServerSchema, UpdateMcpServerInputSchema } from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { sessionOnly } from '../auth/bearer.js'
import { notFound, parse } from '../errors.js'
import { callerOf } from '../users/routes.js'
import {
  createMcpServer,
  deleteMcpServer,
  listMcpServers,
  testMcpServer,
  tryMcpServer,
  updateMcpServer,
  type McpDeps,
} from './servers.js'

type IdRoute = { Params: { id: string } }

/** Anything but a uuid would make the database fail. */
function idOf(request: FastifyRequest<IdRoute>): string {
  const id = McpServerSchema.shape.id.safeParse(request.params.id)
  if (!id.success) throw notFound('There is no such MCP server.')
  return id.data
}

export async function mcpRoutes(app: FastifyInstance, deps: McpDeps): Promise<void> {
  const onRequest = sessionOnly('Sign in to the web app to change MCP servers.')

  app.get('/mcp/servers', (request) => listMcpServers(deps, request.me!))

  app.post('/mcp/servers', { onRequest }, async (request, reply) => {
    const input = parse(CreateMcpServerInputSchema, request.body, 'Check the details of the server.')
    return reply.code(201).send(await createMcpServer(deps, callerOf(request), input))
  })

  app.post('/mcp/servers/try', { onRequest }, (request) => {
    const input = parse(CreateMcpServerInputSchema, request.body, 'Check the details of the server.')
    return tryMcpServer(deps, callerOf(request), input)
  })

  app.patch<IdRoute>('/mcp/servers/:id', { onRequest }, async (request) => {
    const input = parse(UpdateMcpServerInputSchema, request.body, 'Check the details of the server.')
    return updateMcpServer(deps, callerOf(request), idOf(request), input)
  })

  app.delete<IdRoute>('/mcp/servers/:id', { onRequest }, async (request, reply) => {
    await deleteMcpServer(deps, callerOf(request), idOf(request))
    return reply.code(204).send()
  })

  app.post<IdRoute>('/mcp/servers/:id/test', { onRequest }, (request) =>
    testMcpServer(deps, callerOf(request), idOf(request)),
  )
}
