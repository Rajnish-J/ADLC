// The tools of an MCP server as ADLC uses them: names that are unique across all servers, and results as text of a
// limited size. The API uses it for remote servers and VS Code for local ones. Everything a server sends is text from
// outside: nothing in it is trusted.
import { createHash } from 'node:crypto'
import { MCP_TOOL_PREFIX } from '@adlc/contracts'

/** What AI providers accept as the name of a tool. */
const MAX_NAME = 64
const MAX_SLUG = 24
const MAX_TITLE = 100
const MAX_DESCRIPTION = 1_000
/** For one server. More would fill the context of a model with nothing but descriptions. */
export const MAX_TOOLS = 200
/** Less than a chat keeps of a result. */
export const MAX_RESULT_CHARS = 20_000

/** As the protocol describes a tool, as far as it is used here. */
export interface ListedTool {
  name: string
  title?: string | undefined
  description?: string | undefined
  inputSchema: Record<string, unknown>
  annotations?: { title?: string | undefined; readOnlyHint?: boolean | undefined } | undefined
}

/** A tool of a server that is connected. */
export interface RemoteTool {
  /** For a model. */
  name: string
  /** For the server. */
  tool: string
  title: string | null
  description: string
  parameters: Record<string, unknown>
  /** Only when the server says so. Anything else counts as a tool that changes something. */
  readOnly: boolean
}

/** The part of the tool names that stands for the server. It never holds two underscores in a row. */
export const slugOf = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, MAX_SLUG)
    .replace(/^_+|_+$/g, '')

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 3)}...` : text)
const hashOf = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 8)

/** The names for a model, by the names of the server. The same list always gives the same names. */
export function modelNames(slug: string, tools: readonly string[]): Map<string, string> {
  const names = new Map<string, string>()
  const taken = new Set<string>()
  for (const tool of [...new Set(tools)].sort()) {
    const plain = `${MCP_TOOL_PREFIX}${slug}__${tool.replace(/[^a-zA-Z0-9_-]/g, '_')}`
    const name = plain.length > MAX_NAME || taken.has(plain) ? `${plain.slice(0, MAX_NAME - 9)}_${hashOf(tool)}` : plain
    taken.add(name)
    names.set(tool, name)
  }
  return names
}

export function toRemoteTools(server: { name: string; slug: string }, listed: readonly ListedTool[]): RemoteTool[] {
  const tools = listed.slice(0, MAX_TOOLS)
  const names = modelNames(
    server.slug,
    tools.map(({ name }) => name),
  )
  return [...new Map(tools.map((tool) => [tool.name, tool])).values()].map(
    ({ name, title, description, inputSchema, annotations }) => ({
      name: names.get(name)!,
      tool: name,
      title: cut((title ?? annotations?.title ?? '').trim(), MAX_TITLE) || null,
      description: cut((description ?? '').trim(), MAX_DESCRIPTION),
      parameters: inputSchema,
      readOnly: annotations?.readOnlyHint === true,
    }),
  )
}

interface ContentPart {
  type: string
  text?: string | undefined
  data?: string | undefined
  mimeType?: string | undefined
  uri?: string | undefined
  name?: string | undefined
  resource?: { uri?: string; text?: string; blob?: string; mimeType?: string | undefined } | undefined
}

function textOf({ type, text, data, mimeType, uri, name, resource }: ContentPart): string {
  if (type === 'text') return text ?? ''
  if (type === 'resource_link') return `[link: ${[name, uri].filter(Boolean).join(' ')}]`
  if (type === 'resource' && resource) {
    return resource.text ?? `[${resource.mimeType ?? 'file'}: ${resource.uri ?? ''}, not shown]`
  }
  // An image would fill the context with its bytes as text.
  return `[${mimeType ?? type}, ${data?.length ?? 0} characters, not shown]`
}

/** The result of a call as text, cut at a limit. */
export function resultText(
  { content, structuredContent }: { content?: readonly unknown[] | undefined; structuredContent?: unknown },
  clean: (text: string) => string,
  max = MAX_RESULT_CHARS,
): string {
  const parts = (content ?? []).map((part) => textOf(part as ContentPart)).filter(Boolean)
  const whole = parts.length > 0 ? parts.join('\n') : structuredContent ? JSON.stringify(structuredContent) : ''
  const text = clean(whole)
  return text.length > max ? `${text.slice(0, max)}... [cut: ${text.length - max} more characters]` : text
}
