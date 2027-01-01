// The MCP servers that ADLC connects to (ADR 0017). Not the other direction, where ADLC offers tools of its own to the
// coding agents. Organization admins change them, and everyone in the organization may see which ones there are, without
// their credentials.
import { z } from 'zod'

/** `http`: a remote server, which the API calls. `stdio`: a command, which only VS Code starts. */
export const MCP_TRANSPORTS = ['http', 'stdio'] as const
export const McpTransportSchema = z.enum(MCP_TRANSPORTS)
export type McpTransport = z.infer<typeof McpTransportSchema>

/** The start of the name of every tool of an MCP server. No tool of ADLC itself starts with it. */
export const MCP_TOOL_PREFIX = 'mcp__'

/** A tool that a server listed. */
export const McpToolSchema = z.object({
  /** The name for a model: `mcp__<server>__<tool>`. It is unique in the organization. */
  name: z.string().min(1),
  /** The name that the server gave it. */
  tool: z.string().min(1),
  label: z.string().min(1),
  description: z.string(),
  /** Whether the server says that it changes nothing. Without that it counts as a tool that does. */
  readOnly: z.boolean(),
  /** The last test found it, and the one before did not. */
  isNew: z.boolean(),
})
export type McpTool = z.infer<typeof McpToolSchema>

/** What came out when the server was last tested. */
export const McpTestSchema = z.object({
  at: z.iso.datetime(),
  ok: z.boolean(),
  /** What went wrong, without any credential. Null when it worked. */
  problem: z.string().nullable(),
})
export type McpTest = z.infer<typeof McpTestSchema>

export const McpServerSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  transport: McpTransportSchema,
  /** Null for a command. */
  url: z.string().nullable(),
  /** The headers that carry the credentials. Only their names. */
  credentialHeaders: z.array(z.string()),
  /** Null for a remote server. */
  command: z.string().nullable(),
  args: z.array(z.string()),
  /** The environment variables that the command needs. Each person gives their values in VS Code, where they stay. */
  envNames: z.array(z.string()),
  enabled: z.boolean(),
  /** What the last test that worked found. Always empty for a command: the platform cannot test it. */
  tools: z.array(McpToolSchema),
  /** Null until somebody tests it. */
  lastTest: McpTestSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type McpServer = z.infer<typeof McpServerSchema>

/** The answer of GET /mcp/servers. */
export const McpServerListSchema = z.object({
  servers: z.array(McpServerSchema),
  /** False without REPO_CREDENTIAL_KEY: no credential can be stored then. */
  canStoreCredentials: z.boolean(),
})
export type McpServerList = z.infer<typeof McpServerListSchema>

const name = z
  .string()
  .trim()
  .min(1, 'Give it a name.')
  .max(60)
  // The names of its tools are made of it.
  .regex(/[a-z0-9]/i, 'The name needs a letter from a to z or a digit.')

const url = z
  .url({ protocol: /^https?$/, error: 'Give an address that starts with https://.' })
  .max(500)
  .refine((value) => !/^[^/]*\/\/[^/?#]*@/.test(value), 'Leave out the user name and password.')
  // A key in it would be visible to everyone.
  .refine((value) => !/[?#]/.test(value), 'Leave out everything from the ? or # on. Send a key in a header.')

/** What the connection itself decides. */
const RESERVED_HEADER =
  /^(host|connection|content-.*|transfer-encoding|te|trailer|upgrade|expect|accept|accept-.*|keep-alive|cookie|proxy-.*|last-event-id|mcp-.*)$/i

/** Anything else could not be sent in a header. */
const secret = z
  .string()
  .trim()
  .min(1, 'Give the value.')
  .max(4_000)
  .regex(/^[\x20-\x7e]+$/, 'It has characters that cannot be sent.')

const credentials = z
  .strictObject({
    /** Sent as `Authorization: Bearer <token>`. */
    token: secret.regex(/^\S+$/, 'A token has no spaces.').optional(),
    /** For a server that wants its keys in other headers. */
    headers: z
      .array(
        z.strictObject({
          name: z
            .string()
            .trim()
            .max(100)
            .regex(/^[a-z0-9][a-z0-9_-]*$/i, 'Not the name of a header.')
            .refine((header) => !RESERVED_HEADER.test(header), 'This header cannot be set.'),
          value: secret,
        }),
      )
      .max(10)
      .default([]),
  })
  .refine(({ token, headers }) => token !== undefined || headers.length > 0, 'Give a token or a header.')
  .refine(({ token, headers }) => {
    const names = [...(token === undefined ? [] : ['authorization']), ...headers.map((header) => header.name)]
    return new Set(names.map((header) => header.toLowerCase())).size === names.length
  }, 'Name each header once.')

const oneLine = (max: number) =>
  z
    .string()
    .max(max)
    .refine((text) => ![...text].some((char) => char < ' ' || char === '\x7f'), 'Write it on one line.')

/** A name that is looked up on the computer, or a full path. Never a path inside the folder that is open. */
const command = oneLine(500)
  .trim()
  .min(1, 'Give the command.')
  .refine(
    (value) => !/[\\/]/.test(value) || /^(\/|[a-z]:[\\/])/i.test(value),
    'Give the name of a program, such as npx, or its full path.',
  )
  .refine((value) => !/^-/.test(value), 'Give the name of a program, such as npx, or its full path.')
const args = z.array(oneLine(1_000)).max(50)
const envNames = z
  .array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/, 'Only the name of a variable, without its value.'))
  .max(30)
  .refine((names) => new Set(names.map((entry) => entry.toUpperCase())).size === names.length, 'Name each one once.')

/** The body of POST /mcp/servers. */
export const CreateMcpServerInputSchema = z.discriminatedUnion('transport', [
  z.strictObject({
    transport: z.literal('http'),
    name,
    url,
    credentials: credentials.nullable().default(null),
    enabled: z.boolean().default(true),
  }),
  z.strictObject({
    transport: z.literal('stdio'),
    name,
    command,
    args: args.default([]),
    envNames: envNames.default([]),
    enabled: z.boolean().default(true),
  }),
])
export type CreateMcpServerInput = z.input<typeof CreateMcpServerInputSchema>

/** The answer of POST /mcp/servers/try: what a test of a server would find, without saving anything. */
export const McpTrialSchema = z.object({
  /** What went wrong, without any credential. Null when it worked. */
  problem: z.string().nullable(),
  tools: z.array(McpToolSchema),
})
export type McpTrial = z.infer<typeof McpTrialSchema>

/** The body of PATCH /mcp/servers/:id. Fields that are left out do not change. The transport never changes. */
export const UpdateMcpServerInputSchema = z
  .strictObject({
    name: name.optional(),
    enabled: z.boolean().optional(),
    /** Needs `credentials` as well, so that the old ones are not sent to a new address. */
    url: url.optional(),
    /** Replaces all of them. Null removes them. The old ones cannot be read back. */
    credentials: credentials.nullable().optional(),
    command: command.optional(),
    args: args.optional(),
    envNames: envNames.optional(),
  })
  .refine((input) => input.url === undefined || input.credentials !== undefined, {
    path: ['credentials'],
    message: 'Give the credentials again when you change the address.',
  })
export type UpdateMcpServerInput = z.input<typeof UpdateMcpServerInputSchema>
