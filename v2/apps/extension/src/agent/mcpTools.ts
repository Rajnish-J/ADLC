// The tools of MCP servers for the coding agent. Those of a run are in this extension already, so they are reached without
// a connection. Remote servers are called by the platform, which has their credentials, and local ones by VS Code.
import type { McpServer } from '@adlc/contracts'
import { resultText, slugOf, toRemoteTools } from '@adlc/code/mcp-tools'
import { Client, InMemoryTransport, type CallToolResult } from '@modelcontextprotocol/client'
import type { McpServer as ToolServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { LocalServerProblem, type LocalMcpServers } from '../mcp/localServers.js'
import { PlatformError, type PlatformClient } from '../platform/client.js'
import type { ServerTool } from './chosen.js'
import { ToolError, defineTool, type AgentTool } from './tool.js'

/** The tests of a project answer within a minute, and a question to the person before them can take long. */
const RUN_TOOL_MS = 30 * 60_000
/** More arguments than this nobody reads. */
const DETAIL_MAX = 20_000
const anyArguments = z.record(z.string(), z.unknown())

/** What a tool answered. What went wrong is for the model, too. */
function answerOf(text: string, isError: boolean | undefined): string {
  if (isError) throw new ToolError(text || 'The tool failed and did not say why.')
  return text
}

export interface Connected {
  tools: AgentTool[]
  close(): Promise<void>
}

/** The tools of a server that lives in this process. They ask the person themselves where that is needed. */
export async function toolsInProcess(server: ToolServer, leftOut: readonly string[] = []): Promise<Connected> {
  const [here, there] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'adlc-agent', version: '1.0.0' })
  await server.connect(there)
  await client.connect(here)
  const { tools } = await client.listTools()
  return {
    tools: tools
      .filter(({ name }) => !leftOut.includes(name))
      .map(({ name, title, description, inputSchema, annotations }) =>
        defineTool({
          name,
          description: description ?? '',
          input: anyArguments,
          parameters: inputSchema,
          changes: annotations?.readOnlyHint !== true,
          prepare: async (input) => ({
            label: title ?? name,
            // It asks the person itself, or the platform checks it.
            isReading: true,
            run: async (signal) => {
              const options = { signal, timeout: RUN_TOOL_MS, maxTotalTimeout: RUN_TOOL_MS }
              const result = await client.callTool({ name, arguments: input }, options)
              return answerOf(textOf(result), result.isError)
            },
          }),
        }),
      ),
    close: async () => {
      await client.close()
      await server.close()
    },
  }
}

const textOf = ({ content }: CallToolResult) =>
  content.map((part) => (part.type === 'text' ? part.text : `[${part.type}]`)).join('\n')

export interface ServersDeps {
  call: <T>(
    work: (client: Pick<PlatformClient, 'mcpServers' | 'agentServers' | 'callAgentTool'>) => Promise<T>,
  ) => Promise<T>
  local: Pick<LocalMcpServers, 'start'>
  projectKey: string
  /** Takes the secrets out of what a local server says. */
  clean: (text: string) => Promise<string>
}

export interface OpenServers {
  tools: ServerTool[]
  /** Those that can be used. */
  names: string[]
  /** What the person should know about the others. */
  problems: string[]
  close(): Promise<void>
}

/** Opens the servers that are wanted. One that cannot be used costs only its own tools. */
export async function openServers(
  deps: ServersDeps,
  isWanted: (server: McpServer) => boolean,
  signal: AbortSignal,
): Promise<OpenServers> {
  const open: OpenServers & { closers: (() => Promise<void>)[] } = {
    tools: [],
    names: [],
    problems: [],
    closers: [],
    close: async () => void (await Promise.all(open.closers.splice(0).map((close) => close().catch(() => {})))),
  }
  const { servers } = await deps.call((client) => client.mcpServers())
  const wanted = servers.filter((server) => server.enabled && isWanted(server))
  const remote = wanted.filter(({ transport }) => transport === 'http')
  if (remote.length > 0) await addRemote(deps, remote, open)
  try {
    // One after the other: each can ask the person.
    for (const server of wanted.filter(({ transport }) => transport === 'stdio')) {
      await addLocal(deps, server, open, signal)
    }
  } catch (error) {
    await open.close()
    throw error
  }
  return open
}

const questionFor = (label: string, server: string, input: Record<string, unknown>) => {
  const detail = JSON.stringify(input, null, 2)
  if (detail.length > DETAIL_MAX) throw new ToolError('The arguments are too long for a person to check them.')
  return { kind: 'other' as const, title: `${label} on ${server}?`, detail }
}

async function addRemote({ call, projectKey }: ServersDeps, servers: McpServer[], open: OpenServers): Promise<void> {
  const answer = await call((client) =>
    client.agentServers(
      projectKey,
      servers.map(({ id }) => id),
    ),
  )
  for (const { id, name, problem, tools } of answer.servers) {
    if (problem !== null) {
      open.problems.push(`${name}: ${problem}`)
      continue
    }
    open.names.push(name)
    for (const { name: modelName, tool, label, description, parameters, readOnly } of tools) {
      const run = async (input: Record<string, unknown>, signal: AbortSignal) => {
        try {
          const one = { server: id, tool, arguments: input }
          const { text, isError } = await call((client) => client.callAgentTool(projectKey, one, signal))
          return answerOf(text, isError)
        } catch (error) {
          if (error instanceof PlatformError) throw new ToolError(error.message)
          throw error
        }
      }
      const about = { name: modelName, label, description, parameters, readOnly }
      open.tools.push({ server: slugOf(name), name: tool, tool: serverTool(name, about, run) })
    }
  }
}

async function addLocal(
  { local, clean }: ServersDeps,
  server: McpServer,
  open: OpenServers & { closers: (() => Promise<void>)[] },
  signal: AbortSignal,
): Promise<void> {
  try {
    const started = await local.start(server, signal)
    open.closers.push(() => started.close())
    open.names.push(server.name)
    const slug = slugOf(server.name)
    for (const { name, tool, title, ...about } of toRemoteTools({ name: server.name, slug }, started.tools)) {
      const run = async (input: Record<string, unknown>, stop: AbortSignal) => {
        try {
          const result = await started.call(tool, input, stop)
          return answerOf(await clean(resultText(result, (text) => text)), result.isError)
        } catch (error) {
          if (error instanceof LocalServerProblem) throw new ToolError(error.message)
          throw error
        }
      }
      const label = title ?? tool
      open.tools.push({ server: slug, name: tool, tool: serverTool(server.name, { name, label, ...about }, run) })
    }
  } catch (error) {
    if (!(error instanceof LocalServerProblem)) throw error
    open.problems.push(error.message)
  }
}

interface About {
  name: string
  label: string
  description: string
  parameters: Record<string, unknown>
  /** As the server says. Anything else waits for a yes. */
  readOnly: boolean
}

const serverTool = (
  server: string,
  { name, label, description, parameters, readOnly }: About,
  run: (input: Record<string, unknown>, signal: AbortSignal) => Promise<string>,
) =>
  defineTool({
    name,
    description: `${server}: ${description || label}`,
    input: anyArguments,
    parameters,
    changes: !readOnly,
    prepare: async (input) => ({
      label: `${label} on ${server}`,
      ...(readOnly ? {} : { question: questionFor(label, server, input) }),
      run: (signal) => run(input, signal),
    }),
  })
