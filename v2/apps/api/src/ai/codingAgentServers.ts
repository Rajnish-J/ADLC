// The remote MCP servers for the coding agent in VS Code. The platform has their credentials, so it lists their tools and
// makes the calls. VS Code asks the person before a call that changes something (ADR 0015).
import type { AgentServers, AgentToolResult, CallAgentToolInputSchema, Me } from '@adlc/contracts'
import type { FastifyBaseLogger } from 'fastify'
import type { z } from 'zod'
import { toolsOfServer } from '../chat/tools/mcp.js'
import type { Db } from '../db/client.js'
import { HttpError } from '../errors.js'
import { McpProblem, type McpConnections } from '../mcp/connections.js'
import { mcpServersOf } from '../mcp/servers.js'
import { SWITCHED_OFF, switchesOf } from '../tools/switches.js'
import { assertMayUse } from './codingAgent.js'

export interface AgentServerDeps {
  db: Db
  connections: McpConnections
}

/** What can be used now. A server that does not answer costs only its own tools. */
export async function listServerTools(
  { db, connections }: AgentServerDeps,
  me: Me,
  projectKey: string,
  wanted: readonly string[] | undefined,
  signal: AbortSignal,
): Promise<AgentServers> {
  await assertMayUse(db, me, projectKey)
  const orgId = me.organization.id
  const [rows, switches] = await Promise.all([mcpServersOf(db, orgId), switchesOf(db, orgId)])
  const chosen = rows.filter(
    ({ id, transport, enabled }) => transport === 'http' && enabled && (wanted?.includes(id) ?? true),
  )
  const servers = await Promise.all(
    chosen.map(async (row) => {
      const { id, name } = row
      try {
        const tools = (await toolsOfServer(connections, row, signal)).filter((tool) => switches.allows(tool))
        return {
          id,
          name,
          problem: null,
          tools: tools.map(({ name, label, description, access, parameters = {}, server }) => ({
            name,
            tool: server!.tool,
            label,
            description,
            parameters,
            readOnly: access === 'read',
          })),
        }
      } catch (error) {
        if (!(error instanceof McpProblem)) throw error
        return { id, name, problem: error.message, tools: [] }
      }
    }),
  )
  return { servers }
}

/** Calls a tool that a test found and that is on. What goes wrong at the server is an answer for the model. */
export async function callServerTool(
  { db, connections }: AgentServerDeps,
  me: Me,
  projectKey: string,
  { server, tool, arguments: args }: z.output<typeof CallAgentToolInputSchema>,
  { signal, log }: { signal: AbortSignal; log: FastifyBaseLogger },
): Promise<AgentToolResult> {
  await assertMayUse(db, me, projectKey)
  const orgId = me.organization.id
  const [rows, switches] = await Promise.all([mcpServersOf(db, orgId), switchesOf(db, orgId)])
  const row = rows.find(({ id, transport }) => id === server && transport === 'http')
  if (!row?.enabled) {
    throw new HttpError(409, 'server_unavailable', 'The MCP server was removed or switched off.')
  }
  if (!row.foundTools.some(({ name }) => name === tool)) {
    throw new HttpError(409, 'tool_unavailable', 'The MCP server has no such tool.')
  }
  if (!switches.allows({ name: tool, server: { id: row.id, tool } })) {
    throw new HttpError(409, 'tool_unavailable', SWITCHED_OFF)
  }
  log.info({ server: row.id, tool }, 'The coding agent calls a tool of an MCP server')
  try {
    return await connections.call(row, tool, args, signal)
  } catch (error) {
    if (!(error instanceof McpProblem)) throw error
    return { text: error.message, isError: true }
  }
}
