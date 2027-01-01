// The tools of MCP servers in a chat. A tool that does not say that it only reads counts as one that changes something,
// so the person is asked first.
import { z } from 'zod'
import { HttpError } from '../../errors.js'
import { McpProblem, type McpConnections, type McpServerRow } from '../../mcp/connections.js'
import { mcpServersOf } from '../../mcp/servers.js'
import type { RemoteTool } from '../../mcp/tools.js'
import type { StoredCard } from '../approvals.js'
import type { ChatTool, ToolContext } from './tool.js'

/** The server checks its own arguments. */
const anything = z.record(z.string(), z.unknown())

const REMOVED = 'The MCP server was removed or switched off.'

async function callServer(
  { deps, caller, signal }: ToolContext,
  { id, tool }: { id: string; tool: string },
  args: Record<string, unknown>,
): Promise<{ textFromServer: string }> {
  // Read again: an admin may have switched it off since the chat got the tool.
  const row = (await mcpServersOf(deps.db, caller.me.organization.id)).find((server) => server.id === id)
  if (!row?.enabled) throw new HttpError(409, 'server_unavailable', REMOVED)
  const { text, isError } = await deps.connections.call(row, tool, args, signal)
  if (isError) throw new McpProblem(text || 'The tool failed.')
  // Named, so that the model can tell it from what the platform says.
  return { textFromServer: text }
}

const toolOf = (server: NonNullable<ChatTool['server']>, fields: Pick<ChatTool, 'name' | 'label' | 'access'>) => ({
  ...fields,
  server,
  needsProject: false,
  input: anything,
  run: (context: ToolContext, input: Record<string, unknown>) => callServer(context, server, input),
})

function fromRemote({ id, name: serverName }: McpServerRow, remote: RemoteTool): ChatTool {
  const { name, tool, title, description, parameters, readOnly } = remote
  const label = `${title ?? tool} (${serverName})`
  const access = readOnly ? 'read' : 'write'
  return { ...toolOf({ id, name: serverName, tool }, { name, label, access }), description, parameters }
}

/** The tool of a card that the person already saw. The server is asked only when the tool runs. */
export const fromCard = ({ tool, label, access = 'write', server }: StoredCard): ChatTool | null =>
  server ? { ...toolOf(server, { name: tool, label, access }), description: '' } : null

/** The tools of a server that answers now. Throws an McpProblem, which says why, when it does not. */
export const toolsOfServer = async (
  connections: McpConnections,
  row: McpServerRow,
  signal: AbortSignal,
): Promise<ChatTool[]> => (await connections.tools(row, signal)).map((remote) => fromRemote(row, remote))
