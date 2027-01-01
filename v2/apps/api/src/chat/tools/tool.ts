// What a tool of an assistant is. A tool is a thin layer over a service, which it calls as the signed-in person: the
// service checks permissions, records the change and tells open clients, as it does for a route.
import type { ChatDraft, ChatToolAccess, Permission } from '@adlc/contracts'
import { z } from 'zod'
import type { AiClient, ToolDefinition } from '../../ai/client.js'
import type { ProjectAccess } from '../../auth/access.js'
import type { Db } from '../../db/client.js'
import { HttpError } from '../../errors.js'
import type { EventBus } from '../../events/bus.js'
import type { OrchestratorClient } from '../../orchestrator/client.js'
import type { McpConnections } from '../../mcp/connections.js'
import type { Caller } from '../../projects/service.js'
import type { WebDeps } from '../../web/access.js'

/** What the tools work with. */
export interface ChatDeps {
  db: Db
  bus: EventBus
  orchestrator: OrchestratorClient | null
  ai: AiClient | null
  connections: McpConnections
  web: WebDeps
}

export interface ToolContext {
  deps: ChatDeps
  /** The person. Changes are recorded as made in a chat. */
  caller: Caller
  sessionId: string
  /** The project the chat is about, or for an approved change the project on its card. */
  access: ProjectAccess | null
  /** Aborted when the person leaves. */
  signal?: AbortSignal
  /** Called when a draft was saved. */
  onDraft?: (draft: ChatDraft) => void
}

export interface ChatTool {
  name: string
  /** The name of the action, for people. */
  label: string
  access: ChatToolAccess
  /** What the person must be allowed to do. A tool without it is for everyone who may see the project. */
  permission?: Permission
  /** Whether it works only in the project of the chat. */
  needsProject: boolean
  description: string
  input: z.ZodType
  /** The arguments as the model is told to write them, when `input` accepts more than that. */
  shownInput?: z.ZodType
  /** A JSON Schema to show to the model as it is, for a tool that is not ours. */
  parameters?: Record<string, unknown>
  /** The MCP server behind it, and the name that the server knows the tool by. */
  server?: { id: string; name: string; tool: string }
  /** Looks at a call before the person is asked, and names the card. It throws when the call cannot work. */
  cardLabel?(context: ToolContext, input: never): Promise<string>
  run(context: ToolContext, input: never): Promise<unknown>
}

interface ToolOf<S extends z.ZodType> extends Omit<ChatTool, 'input' | 'run' | 'access' | 'needsProject'> {
  input: S
}

/** Looks something up. It may name another project than the one of the chat. */
export const readTool = <S extends z.ZodType>(
  tool: ToolOf<S> & { run(context: ToolContext, input: z.output<S>): Promise<unknown> },
): ChatTool => ({ ...tool, access: 'read', needsProject: false })

/** Makes a change in the project of the chat. It never runs before the person approved the call. */
export const writeTool = <S extends z.ZodType>(
  tool: ToolOf<S> & {
    permission: Permission
    run(context: ToolContext & { access: ProjectAccess }, input: z.output<S>): Promise<unknown>
  },
): ChatTool => ({ ...tool, access: 'write', needsProject: true }) as ChatTool

export const projectField = {
  project: z.string().trim().min(1).max(20).optional().describe('The key of a project. Default: the one of the chat.'),
}

/** The project a lookup is about. */
export function keyOf({ access }: ToolContext, named: string | undefined): string {
  const key = named ?? access?.project.key
  if (!key) throw new HttpError(400, 'no_project', 'No project is picked. Ask the person which project they mean.')
  return key
}

/** The tool as the model sees it. */
export function definitionOf({ name, description, input, shownInput, parameters: given }: ChatTool): ToolDefinition {
  if (given) return { name, description, parameters: given }
  const parameters: Record<string, unknown> = {
    ...z.toJSONSchema(shownInput ?? input, { io: 'input', unrepresentable: 'any' }),
  }
  delete parameters['$schema']
  return { name, description, parameters }
}
