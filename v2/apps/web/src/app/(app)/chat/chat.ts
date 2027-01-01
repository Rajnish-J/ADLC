// A conversation, without React: what its saved messages and the answer under way look like, and where a draft leads.
import {
  ChatSelectionSchema,
  type ApprovalCard,
  type ChatAssistantInfo,
  type ChatDraft,
  type ChatOption,
  type ChatSelection,
  type ChatSessionDetail,
  type ChatSessionMessage,
  type ChatStreamEvent,
  type DraftKind,
} from '@adlc/contracts'
import { z } from 'zod'

export type ToolState = 'running' | 'ok' | 'failed' | 'waiting' | 'rejected'

export type ChatItem =
  | { kind: 'user'; text: string }
  | { kind: 'text'; text: string; interrupted: boolean }
  | { kind: 'note'; text: string }
  | { kind: 'selection'; selection: ChatSelection }
  | { kind: 'tool'; callId: string; label: string; state: ToolState }

/** The names people know the tools by. */
export const toolLabels = (assistants: readonly ChatAssistantInfo[], options: readonly ChatOption[] = []) =>
  new Map([
    // Only an answer with many tools has it.
    ['request_tools', 'Get more tools'] as const,
    ...options.flatMap(({ kind, id, name }) => (kind === 'tool' ? [[id, name] as const] : [])),
    ...assistants.flatMap(({ tools }) => tools.map(({ name, label }) => [name, label] as const)),
  ])

const MetadataSchema = z.object({
  interrupted: z.boolean().optional().catch(undefined),
  notes: z.array(z.string()).optional().catch(undefined),
  selection: ChatSelectionSchema.optional().catch(undefined),
  cards: z
    .record(z.string(), z.object({ label: z.string(), status: z.string() }))
    .optional()
    .catch(undefined),
})
const metadataOf = ({ metadata }: ChatSessionMessage) => MetadataSchema.safeParse(metadata ?? {}).data ?? {}

/** Whether a tool did its work. Its result says so, unless it was cut off for its length: then it did. */
function succeeded(content: string): boolean {
  return !/^\{"ok":false\b/.test(content)
}

/** What was said and done, in order. */
export function itemsOf(messages: readonly ChatSessionMessage[], labels: ReadonlyMap<string, string>): ChatItem[] {
  const results = new Map(messages.flatMap(({ toolCallId, content }) => (toolCallId ? [[toolCallId, content]] : [])))
  return messages.flatMap((message): ChatItem[] => {
    const { role, content, toolCalls } = message
    if (role === 'tool') return []
    if (role === 'user') return [{ kind: 'user', text: content }]
    const { interrupted = false, cards = {}, notes = [], selection } = metadataOf(message)
    const tools = toolCalls.map(({ id, name }): ChatItem => {
      const card = Object.hasOwn(cards, id) ? cards[id] : undefined
      const result = results.get(id)
      const state =
        card?.status === 'rejected'
          ? 'rejected'
          : card?.status === 'pending'
            ? 'waiting'
            : result === undefined
              ? 'running'
              : succeeded(result)
                ? 'ok'
                : 'failed'
      return { kind: 'tool', callId: id, label: card?.label ?? labels.get(name) ?? name, state }
    })
    return [
      ...notes.map((text) => ({ kind: 'note' as const, text })),
      ...(selection ? [{ kind: 'selection' as const, selection }] : []),
      ...(content ? [{ kind: 'text' as const, text: content, interrupted }] : []),
      ...tools,
    ]
  })
}

/** The answer under way, on top of what is saved. */
export interface Live {
  items: ChatItem[]
  /** Results of calls in saved messages: those of cards the person has just answered. */
  results: Record<string, ToolState>
  cards: ApprovalCard[]
  drafts: ChatDraft[]
  /** What the person should know about how it ended. */
  notice: { text: string; failed: boolean } | null
}
export const IDLE: Live = { items: [], results: {}, cards: [], drafts: [], notice: null }

export const startLive = (text?: string): Live => ({
  ...IDLE,
  items: text === undefined ? [] : [{ kind: 'user', text }],
})

const STEP_LIMIT = 'The assistant used all the steps it has for one answer. Ask it to go on.'

export function applyEvent(live: Live, event: ChatStreamEvent): Live {
  const { items } = live
  switch (event.type) {
    case 'text': {
      const last = items.at(-1)
      if (last?.kind !== 'text')
        return { ...live, items: [...items, { kind: 'text', text: event.text, interrupted: false }] }
      return { ...live, items: [...items.slice(0, -1), { ...last, text: last.text + event.text }] }
    }
    case 'note':
      return { ...live, items: [...items, { kind: 'note', text: event.text }] }
    case 'selection':
      return { ...live, items: [...items, { kind: 'selection', selection: event.selection }] }
    case 'tool_call': {
      const { callId, label } = event
      return { ...live, items: [...items, { kind: 'tool', callId, label, state: 'running' }] }
    }
    case 'tool_result': {
      const state = event.ok ? 'ok' : 'failed'
      return {
        ...live,
        items: items.map((item) => (item.kind === 'tool' && item.callId === event.callId ? { ...item, state } : item)),
        results: { ...live.results, [event.callId]: state },
      }
    }
    case 'approval_required': {
      const { card } = event
      return {
        ...live,
        cards: [...live.cards, card],
        items: items.map((item) =>
          item.kind === 'tool' && item.callId === card.callId ? { ...item, state: 'waiting' } : item,
        ),
      }
    }
    case 'draft':
      return { ...live, drafts: withDraft(live.drafts, event.draft) }
    case 'done':
      return event.reason === 'step_limit' ? { ...live, notice: { text: STEP_LIMIT, failed: false } } : live
    case 'error':
      return { ...live, notice: { text: event.message, failed: true } }
  }
}

/** What the step in which tools were picked says, in one line. */
export function selectionText({ by, picked, total }: ChatSelection): string {
  if (by === 'none') return `All ${total} tools are offered`
  if (picked.length === 0) return `None of ${total} tools picked`
  return `${picked.length} of ${total} tools picked`
}

/** The drafts with the newest version of one of them, which stays where it is. New ones come first. */
export const withDraft = (drafts: readonly ChatDraft[], next: ChatDraft): ChatDraft[] =>
  drafts.some(({ id }) => id === next.id)
    ? drafts.map((draft) => (draft.id === next.id ? next : draft))
    : [next, ...drafts]

/** Everything to show: what is saved, with the answer under way on top. */
export function conversationOf(detail: ChatSessionDetail, live: Live, labels: ReadonlyMap<string, string>) {
  const saved = itemsOf(detail.messages, labels).map((item) => {
    const state =
      item.kind === 'tool' && Object.hasOwn(live.results, item.callId) ? live.results[item.callId] : undefined
    return item.kind === 'tool' && state ? { ...item, state } : item
  })
  const answered = new Set(Object.keys(live.results))
  return {
    items: [...saved, ...live.items],
    cards: [...detail.approvals, ...live.cards].filter(({ callId }) => !answered.has(callId)),
    drafts: live.drafts.reduce((drafts, draft) => withDraft(drafts, draft), detail.drafts),
  }
}

/** Whether what was read before a stop is saved, so that the saved messages can take its place. */
export const isSaved = (live: Live, messages: readonly ChatSessionMessage[]): boolean =>
  !live.items.some(({ kind }) => kind === 'text') || messages.at(-1)?.role !== 'user'

// Drafts

export const DRAFT_NAMES: Record<DraftKind, string> = {
  project: 'New project',
  workflow: 'New workflow',
  agent: 'New agent',
  skill: 'New skill',
  stories: 'New stories',
}

/** Where each thing that a draft created can be seen. */
export function createdLinks({ kind, result }: Pick<ChatDraft, 'kind' | 'result'>): { label: string; href: string }[] {
  if (!result) return []
  const project = `/projects/${result.projectKey}`
  return result.created.map(({ id, label }) => {
    const pages: Record<DraftKind, string> = {
      project,
      workflow: `${project}/workflow/${id}`,
      agent: `${project}/agents/${id}`,
      skill: `${project}/skills/${id}`,
      // The label is the key of the story, for example DEMO-42.
      stories: `${project}/stories/${label.slice(label.lastIndexOf('-') + 1)}`,
    }
    return { label, href: pages[kind] }
  })
}

export const isExpired = ({ expiresAt }: Pick<ApprovalCard, 'expiresAt'>, now: number) => Date.parse(expiresAt) <= now

/** Turns the name of a field, such as acceptanceCriteria, into words. */
export const fieldName = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, (_, before: string, after: string) => `${before} ${after.toLowerCase()}`)
    .replaceAll('_', ' ')
