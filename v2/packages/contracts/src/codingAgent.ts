// The coding agent of ADLC, which works in VS Code (ADR 0015), and the gateway that passes its requests to a model.
import { z } from 'zod'

/** Its name in the list of coding agents, as workflows and projects name it. */
export const ADLC_HARNESS = 'adlc'

/** Whether the coding agent may send code of the project to an AI provider. A setting of its own, `codeToAi`. */
export const CodeToAiSchema = z.boolean()

/** What the settings of a project say about it. Without a setting, or with one that cannot be read: no. */
export const codeToAiOf = (settings: Record<string, unknown>): boolean =>
  CodeToAiSchema.safeParse(settings.codeToAi).data ?? false

/** How large a request to the gateway may be: the whole conversation is sent each time. */
export const AGENT_REQUEST_MAX_BYTES = 8 * 1024 * 1024
export const AGENT_MESSAGES_MAX = 2_000
export const AGENT_TOOLS_MAX = 200

/** What providers accept as the name of a tool. */
const toolName = z.string().regex(/^[\w-]{1,128}$/, 'A tool has a name of letters, digits, _ and -.')

export const AgentToolCallSchema = z.strictObject({
  /** Joins a call with its result. */
  id: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
  /** The JSON text that the model wrote. */
  arguments: z.string(),
})
export type AgentToolCall = z.infer<typeof AgentToolCallSchema>

export const AgentMessageSchema = z.discriminatedUnion('role', [
  z.strictObject({ role: z.literal('user'), content: z.string().min(1) }),
  z.strictObject({
    role: z.literal('assistant'),
    content: z.string(),
    toolCalls: z.array(AgentToolCallSchema).max(AGENT_TOOLS_MAX).optional(),
  }),
  z.strictObject({ role: z.literal('tool'), content: z.string(), toolCallId: z.string().min(1).max(200) }),
])
export type AgentMessage = z.infer<typeof AgentMessageSchema>

/** One request of the coding agent to a model. The gateway runs no tools and keeps nothing of it. */
export const AskAgentModelInputSchema = z.strictObject({
  /** An id of GET /ai/models. Null for the default one. */
  model: z.string().min(1).max(300).nullable(),
  /** The instructions for the model. */
  system: z.string().min(1),
  messages: z.array(AgentMessageSchema).min(1).max(AGENT_MESSAGES_MAX),
  tools: z
    .array(
      z.strictObject({
        name: toolName,
        description: z.string().min(1).max(10_000),
        /** A JSON Schema of the arguments. */
        parameters: z.record(z.string(), z.unknown()),
      }),
    )
    .max(AGENT_TOOLS_MAX),
})
export type AskAgentModelInput = z.infer<typeof AskAgentModelInputSchema>

export const AgentUsageSchema = z.object({
  promptTokens: z.int().nonnegative(),
  completionTokens: z.int().nonnegative(),
})
export type AgentUsage = z.infer<typeof AgentUsageSchema>

/** The answer, as it is written. A stream without `done` or `error` at its end was cut off. */
export const AgentModelEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.literal('tool_call'), call: AgentToolCallSchema }),
  z.object({
    type: z.literal('done'),
    /** The one that answered. */
    model: z.string(),
    /** Whether the provider stopped because the answer got too long. What it says last is then not complete. */
    cut: z.boolean(),
    /** Null when the provider does not say. */
    usage: AgentUsageSchema.nullable(),
  }),
  z.object({
    type: z.literal('error'),
    error: z.string(),
    message: z.string(),
    /** With `tool_call_refused`: the tool whose call the provider refused, when it names one that was offered. */
    tool: z.string().optional(),
  }),
])
export type AgentModelEvent = z.infer<typeof AgentModelEventSchema>

/** The provider refused the request because of a call that the model made. Another try can work. */
export const TOOL_CALL_REFUSED = 'tool_call_refused'
/** The project does not allow that code goes to an AI provider. */
export const CODE_NOT_ALLOWED = 'code_not_allowed'

// The MCP servers that the platform connects to, for the coding agent. Local commands run in VS Code without the platform.

/** The query of GET /projects/:key/coding-agent/tools. */
export const AgentServersQuerySchema = z.strictObject({
  /** The ids of the servers, with commas between them. Every server that is on when left out. */
  servers: z
    .string()
    .max(4_000)
    .transform((text) => text.split(',').filter(Boolean))
    .pipe(z.array(z.uuid()).max(100))
    .optional(),
})

export const AgentServerToolSchema = z.object({
  /** For the model: `mcp__<server>__<tool>`. */
  name: z.string(),
  /** As the server calls it. */
  tool: z.string(),
  label: z.string(),
  description: z.string(),
  /** A JSON Schema of the arguments. */
  parameters: z.record(z.string(), z.unknown()),
  /** Whether it only reads. Anything else waits for a yes of the person in VS Code. */
  readOnly: z.boolean(),
})
export type AgentServerTool = z.infer<typeof AgentServerToolSchema>

/** The answer of GET /projects/:key/coding-agent/tools. */
export const AgentServersSchema = z.object({
  servers: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      /** Why its tools cannot be used now. Null when they can. */
      problem: z.string().nullable(),
      /** Without those that an admin switched off. */
      tools: z.array(AgentServerToolSchema),
    }),
  ),
})
export type AgentServers = z.infer<typeof AgentServersSchema>

/** The body of POST /projects/:key/coding-agent/tools/call. VS Code asks the person before it sends one that changes something. */
export const CallAgentToolInputSchema = z.strictObject({
  server: z.uuid(),
  /** As the server calls it. */
  tool: z.string().min(1).max(200),
  arguments: z.record(z.string(), z.unknown()).default({}),
})
export type CallAgentToolInput = z.input<typeof CallAgentToolInputSchema>

export const AgentToolResultSchema = z.object({
  text: z.string(),
  /** The tool, or the connection to its server, failed. */
  isError: z.boolean(),
})
export type AgentToolResult = z.infer<typeof AgentToolResultSchema>
