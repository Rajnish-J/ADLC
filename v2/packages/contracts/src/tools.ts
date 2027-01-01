// The tools that assistants can use, by group, and the switches that organization admins have for them. Everyone in the
// organization may see them.
import { z } from 'zod'
import { ChatToolAccessSchema } from './chat.js'

/** `builtin`: the tools of ADLC itself. `web`: reading the web. `mcp`: the tools of one MCP server. */
export const TOOL_SET_KINDS = ['builtin', 'web', 'mcp'] as const
export const ToolSetKindSchema = z.enum(TOOL_SET_KINDS)
export type ToolSetKind = z.infer<typeof ToolSetKindSchema>

export const ToolSettingSchema = z.object({
  /** The name for a model. It is unique in the organization. */
  name: z.string(),
  label: z.string(),
  description: z.string(),
  access: ChatToolAccessSchema,
  enabled: z.boolean(),
  /** The last test of its server found it, and the one before did not. */
  isNew: z.boolean(),
  /** The names of the assistants that have it. Every chat can have the others, when a person attaches them. */
  assistants: z.array(z.string()),
})
export type ToolSetting = z.infer<typeof ToolSettingSchema>

export const ToolSetSchema = z.object({
  /** `builtin`, `web`, or the id of an MCP server. */
  id: z.string(),
  kind: ToolSetKindSchema,
  name: z.string(),
  /** When it is off, all of its tools are. */
  enabled: z.boolean(),
  /** Why its tools do not work now, such as a failed test. Null when they do. */
  problem: z.string().nullable(),
  tools: z.array(ToolSettingSchema),
})
export type ToolSet = z.infer<typeof ToolSetSchema>

/** The answer of GET /tools. */
export const ToolListSchema = z.object({ groups: z.array(ToolSetSchema) })
export type ToolList = z.infer<typeof ToolListSchema>

/** The body of PATCH /tools. */
export const SwitchToolInputSchema = z.strictObject({
  /** The id of the group. */
  group: z.string().min(1).max(100),
  /** The name of one tool. Null switches the whole group, and keeps the switches of its tools. */
  tool: z.string().min(1).max(200).nullable().default(null),
  enabled: z.boolean(),
})
export type SwitchToolInput = z.input<typeof SwitchToolInputSchema>
