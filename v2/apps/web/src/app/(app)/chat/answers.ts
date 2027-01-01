// What stands below and behind an answer, without React: what it took, what its tools did, and the chat as a file.
import {
  ChatSelectionSchema,
  ChatUsageSchema,
  RememberedSchema,
  type ChatSession,
  type ChatSessionMessage,
  type ChatStreamEvent,
  type Remembered,
} from '@adlc/contracts'
import { z } from 'zod'
import { minute } from '../../../lib/format.ts'
import type { ChatItem } from './chat.ts'
import { nameOf } from './models.ts'

const MetadataSchema = z.object({
  usage: ChatUsageSchema.optional().catch(undefined),
  selection: ChatSelectionSchema.optional().catch(undefined),
  ms: z.number().optional().catch(undefined),
})
const metadataOf = ({ metadata }: ChatSessionMessage) => MetadataSchema.safeParse(metadata ?? {}).data ?? {}

// One turn: a question and everything until the next one.

/** What the answers of one turn took together. Fields that nobody knows are null. */
export interface TurnSummary {
  models: string[]
  promptTokens: number | null
  completionTokens: number | null
  ms: number | null
}

const add = (sum: number | null, value: number | undefined) => (value === undefined ? sum : (sum ?? 0) + value)

/** The summaries of all turns, in the order of `turnsIn`. */
export function summariesOf(messages: readonly ChatSessionMessage[]): TurnSummary[] {
  const turns: TurnSummary[] = []
  for (const message of messages) {
    if (message.role === 'user' || turns.length === 0) {
      turns.push({ models: [], promptTokens: null, completionTokens: null, ms: null })
    }
    const turn = turns.at(-1)!
    const { usage, selection, ms } = metadataOf(message)
    // Picking the tools came first, and is part of what the answer took.
    for (const one of [usage, selection?.usage]) {
      if (one && !turn.models.includes(one.model)) turn.models.push(one.model)
      turn.promptTokens = add(turn.promptTokens, one?.promptTokens)
      turn.completionTokens = add(turn.completionTokens, one?.completionTokens)
    }
    turn.ms = add(add(turn.ms, selection?.ms), usage?.ms ?? ms)
  }
  return turns
}

/** The message to rate for each turn: the last one of its answer. Null when it is not saved. */
export function answerIdsOf(messages: readonly ChatSessionMessage[]): (string | null)[] {
  const ids: (string | null)[] = []
  for (const { id, role } of messages) {
    if (role === 'user' || ids.length === 0) ids.push(null)
    if (role === 'assistant') ids[ids.length - 1] = id
  }
  return ids
}

/** Splits what is shown at each thing the person said. The number is the place of the item in the whole list. */
export function turnsIn(items: readonly ChatItem[]): { item: ChatItem; index: number }[][] {
  const turns: { item: ChatItem; index: number }[][] = []
  items.forEach((item, index) => {
    if (item.kind === 'user' || turns.length === 0) turns.push([])
    turns.at(-1)!.push({ item, index })
  })
  return turns
}

/** The answer of a turn as the model wrote it, to copy. */
export const answerText = (turn: readonly { item: ChatItem }[]): string =>
  turn.flatMap(({ item }) => (item.kind === 'text' ? [item.text.trim()] : [])).join('\n\n')

export const timeText = (ms: number): string => {
  if (ms < 1000) return `${ms} ms`
  const seconds = ms / 1000
  if (seconds < 60) return `${seconds.toFixed(1)} s`
  return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`
}

const count = new Intl.NumberFormat('en')

/** Such as "Claude Opus 5.6, 1,200 tokens in, 80 out, 3.4 s". Null when nothing is known, as for older messages. */
export function summaryText(summary: TurnSummary | undefined, labels: ReadonlyMap<string, string>): string | null {
  if (!summary) return null
  const { models, promptTokens, completionTokens, ms } = summary
  const parts = [
    ...models.map((id) => labels.get(id) ?? nameOf(id)),
    ...(promptTokens === null ? [] : [`${count.format(promptTokens)} tokens in`]),
    ...(completionTokens === null
      ? []
      : [`${count.format(completionTokens)}${promptTokens === null ? ' tokens' : ''} out`]),
    ...(ms === null ? [] : [timeText(ms)]),
  ]
  return parts.length > 0 ? parts.join(', ') : null
}

// Tools.

export interface ToolDetail {
  input: string | null
  /** What came out, or what went wrong. Null while it runs. */
  output: string | null
  ms: number | null
}

/** JSON for people. Text that is no JSON, such as a result that was cut, stays as it is. */
function pretty(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

/** A result without what is only for the model around it. */
function outputOf(content: string): string {
  try {
    const { ok, result, error } = JSON.parse(content) as { ok?: boolean; result?: unknown; error?: unknown }
    if (ok === false && typeof error === 'string') return error
    if (ok === true) return typeof result === 'string' ? result : (JSON.stringify(result ?? null, null, 2) ?? '')
  } catch {
    // Cut off, or not from one of our tools.
  }
  return pretty(content)
}

const inputOf = (text: string) => (/^\s*(\{\s*\})?\s*$/.test(text) ? null : pretty(text))

/** What went into each call and what came out, by its id. */
export function toolDetails(messages: readonly ChatSessionMessage[]): Map<string, ToolDetail> {
  const details = new Map<string, ToolDetail>()
  for (const { toolCalls } of messages) {
    for (const call of toolCalls) details.set(call.id, { input: inputOf(call.arguments), output: null, ms: null })
  }
  for (const message of messages) {
    if (message.toolCallId === null) continue
    const detail = details.get(message.toolCallId)
    if (detail) Object.assign(detail, { output: outputOf(message.content), ms: metadataOf(message).ms ?? null })
  }
  return details
}

/** The same for the answer under way. */
export function withEvent(details: ReadonlyMap<string, ToolDetail>, event: ChatStreamEvent): Map<string, ToolDetail> {
  const next = new Map(details)
  if (event.type === 'tool_call') {
    next.set(event.callId, { input: event.arguments ? inputOf(event.arguments) : null, output: null, ms: null })
  } else if (event.type === 'tool_result') {
    const known = next.get(event.callId)
    next.set(event.callId, {
      input: known?.input ?? null,
      output: event.content === undefined ? null : outputOf(event.content),
      ms: event.ms ?? null,
    })
  }
  return next
}

/** What is saved, with the answer under way on top. A card that was just answered has its input only in what is saved. */
export function mergeDetails(
  saved: ReadonlyMap<string, ToolDetail>,
  live: ReadonlyMap<string, ToolDetail>,
): Map<string, ToolDetail> {
  const merged = new Map(saved)
  for (const [id, detail] of live) merged.set(id, { ...detail, input: detail.input ?? saved.get(id)?.input ?? null })
  return merged
}

/** What a call remembered for the person. Null for any other call. */
export function rememberedBy(detail: ToolDetail | undefined): Remembered | null {
  if (!detail?.output?.includes('"remembered"')) return null
  try {
    return RememberedSchema.safeParse(JSON.parse(detail.output)).data?.remembered ?? null
  } catch {
    return null
  }
}

/** The web page that a call read. Null for any other call. */
export function pageReadBy(detail: ToolDetail | undefined): { url: string; title: string } | null {
  if (!detail?.output?.includes('"textFromPage"')) return null
  try {
    const { url, title, textFromPage } = JSON.parse(detail.output) as Record<string, unknown>
    if (typeof url !== 'string' || typeof textFromPage !== 'string' || !/^https?:\/\//.test(url)) return null
    return { url, title: typeof title === 'string' ? title : '' }
  } catch {
    return null
  }
}

/** How much of a result is shown at first. */
export const SHOWN_CHARS = 1_500

// The chat as a file.

/** A code block that nothing in the text can end. */
function fenced(text: string, language = ''): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${language}\n${text}\n${fence}`
}

/** The whole chat as Markdown: what was said, what the tools did, and when. */
export function transcriptOf(
  session: Pick<ChatSession, 'title' | 'createdAt'>,
  messages: readonly ChatSessionMessage[],
  toolLabels: ReadonlyMap<string, string>,
  modelLabels: ReadonlyMap<string, string>,
): string {
  const details = toolDetails(messages)
  const parts = [`# ${session.title.replace(/\s+/g, ' ')}`, `Started ${minute(session.createdAt)}.`]
  for (const message of messages) {
    const { role, content, toolCalls, createdAt } = message
    if (role === 'tool') continue
    const { usage } = metadataOf(message)
    const model = usage ? ` (${modelLabels.get(usage.model) ?? nameOf(usage.model)})` : ''
    parts.push(`## ${role === 'user' ? 'You' : `Assistant${model}`}, ${minute(createdAt)}`)
    if (content.trim()) parts.push(content.trim())
    for (const { id, name } of toolCalls) {
      const { input, output, ms } = details.get(id)!
      parts.push(`**Tool: ${toolLabels.get(name) ?? name}**${ms === null ? '' : `, ${timeText(ms)}`}`)
      if (input) parts.push('Input:', fenced(input, 'json'))
      parts.push(...(output === null ? ['No result.'] : ['Result:', fenced(output)]))
    }
  }
  return `${parts.join('\n\n')}\n`
}

/** A name that every file system takes. */
export function fileName(title: string): string {
  const name = title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .toLowerCase()
    .slice(0, 60)
    .replace(/^-+|-+$/g, '')
  return `${name || 'chat'}.md`
}
