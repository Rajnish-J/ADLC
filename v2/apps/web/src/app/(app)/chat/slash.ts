// The menu that opens with a slash in the message box, without React: where the slash is, and what matches.
import type { ChatAttachmentInput, ChatAttachmentKind, ChatMode, ChatOption } from '@adlc/contracts'

export const KIND_NAMES: Record<ChatAttachmentKind, { one: string; many: string }> = {
  agent: { one: 'Agent', many: 'Agents' },
  skill: { one: 'Skill', many: 'Skills' },
  mcp: { one: 'MCP server', many: 'MCP servers' },
  tool: { one: 'Tool', many: 'Tools' },
}
const KINDS = Object.keys(KIND_NAMES) as ChatAttachmentKind[]

export const MODES: { value: ChatMode; label: string; description: string }[] = [
  {
    value: 'normal',
    label: 'Normal',
    description: 'Looks things up on its own, and asks before it changes something.',
  },
  { value: 'ask', label: 'Ask first', description: 'Asks before it uses any tool.' },
  { value: 'chat', label: 'Chat only', description: 'Uses no tools. It only answers.' },
]

export interface Token {
  /** What was typed after the slash, up to the cursor. */
  query: string
  /** Where the slash is, and where the cursor is. */
  start: number
  end: number
}

/** The word at the cursor when it starts with a slash. A path or an address has its slash inside a word. */
export function tokenAt(text: string, cursor: number): Token | null {
  const match = /(?:^|\s)\/([^\s/]*)$/.exec(text.slice(0, cursor))
  if (!match) return null
  const query = match[1]!
  return { query, start: cursor - query.length - 1, end: cursor }
}

/** The text without the token. */
export const withoutToken = (text: string, { start, end }: Token) => text.slice(0, start) + text.slice(end)

/** The text with a slash at the cursor that opens the menu, and where the cursor is then. */
export function withSlash(text: string, cursor: number): { text: string; cursor: number } {
  const slash = cursor === 0 || /\s$/.test(text.slice(0, cursor)) ? '/' : ' /'
  return { text: text.slice(0, cursor) + slash + text.slice(cursor), cursor: cursor + slash.length }
}

export const isSame = (a: ChatAttachmentInput) => (b: ChatAttachmentInput) => a.kind === b.kind && a.id === b.id

export interface OptionGroup {
  kind: ChatAttachmentKind
  options: ChatOption[]
  /** How many more match. */
  more: number
}

/** What matches, by kind. A name or hint that starts with the query comes before one that only has it somewhere. */
export function matching(options: readonly ChatOption[], query: string, max = 6): OptionGroup[] {
  const wanted = query.toLowerCase()
  const rank = ({ name, hint }: ChatOption) => {
    const texts = [name.toLowerCase(), hint.toLowerCase()]
    if (texts.some((text) => text.startsWith(wanted))) return 0
    return texts.some((text) => text.includes(wanted)) ? 1 : 2
  }
  return KINDS.flatMap((kind) => {
    const found = options.filter((option) => option.kind === kind && rank(option) < 2).sort((a, b) => rank(a) - rank(b))
    return found.length > 0 ? [{ kind, options: found.slice(0, max), more: Math.max(0, found.length - max) }] : []
  })
}

/** The list with one more. A chat has one agent, so another one takes its place. */
export const attach = (list: readonly ChatAttachmentInput[], added: ChatAttachmentInput): ChatAttachmentInput[] =>
  list.some(isSame(added))
    ? inputsOf(list)
    : inputsOf([...list.filter(({ kind }) => kind !== 'agent' || added.kind !== 'agent'), added])

export const detach = (list: readonly ChatAttachmentInput[], gone: ChatAttachmentInput): ChatAttachmentInput[] =>
  inputsOf(list.filter((one) => !isSame(gone)(one)))

/** Without the names, which the API adds. */
const inputsOf = (list: readonly ChatAttachmentInput[]) => list.map(({ kind, id }) => ({ kind, id }))
