// The insights into memory, without React: what the address says, and words and links for what the API gives.
import {
  ChatAssistantSchema,
  MemoryInsightsQuerySchema,
  MemoryPreviewQuerySchema,
  type ChatAssistant,
  type GivenLevel,
  type MemoryInsight,
  type MemoryLevel,
  type MemoryOrigin,
  type MemoryShown,
} from '@adlc/contracts'
import { counted, number } from '../context/context.ts'

export interface InsightsFilter {
  show: MemoryShown
  page: number
  /** For the preview. The chat is null for a new one. */
  chat: string | null
  /** Null for the one that the chat has. */
  assistant: ChatAssistant | null
}

/** What the API would refuse counts as not given. */
export function insightsOf(params: Record<string, string | string[] | undefined>): InsightsFilter {
  const { show, page } = MemoryInsightsQuerySchema.shape
  return {
    show: show.safeParse(params.show).data ?? 'all',
    page: page.safeParse(params.page).data ?? 1,
    chat: MemoryPreviewQuerySchema.shape.chat.safeParse(params.chat).data ?? null,
    assistant: ChatAssistantSchema.safeParse(params.assistant).data ?? null,
  }
}

/** For the address. What is as usual is left out. */
export const insightsQuery = ({ show, page, chat, assistant }: InsightsFilter) => ({
  ...{ view: 'insights', chat, assistant },
  show: show === 'all' ? null : show,
  page: page === 1 ? null : page,
})

export const LEVELS: Record<MemoryLevel | GivenLevel, string> = {
  project: 'Project',
  story: 'One story',
  personal: 'You, all chats',
  conversation: 'You, one chat',
  note: 'Your notes on answers',
}

export function useText({ use, runs }: Pick<MemoryInsight, 'use' | 'runs'>): string {
  const byRuns = runs > 0 ? `, and given to ${counted(runs, 'run')}` : ''
  switch (use) {
    case 'always':
      return `given to every chat it is for${byRuns}`
    case 'no_room':
      return `no room for it in a chat${byRuns}`
    case 'runs':
      return `given to ${counted(runs, 'run')}`
    case 'never':
      return 'never given to a run'
    case 'off':
      return 'no longer given to anyone'
  }
}

const GONE: Record<MemoryOrigin['type'], string> = {
  person: 'a removed user',
  chat: 'a deleted chat',
  story: 'a deleted story',
  run: 'a deleted run',
  debug: 'a solved failure that is gone',
}
const PATHS: Record<MemoryOrigin['type'], ((projectKey: string, ref: string) => string) | null> = {
  person: null,
  chat: (_key, ref) => `/chat/${ref}`,
  story: (key, ref) => `/projects/${key}/stories/${ref}`,
  run: (key, ref) => `/projects/${key}/workflow/runs/${ref}`,
  debug: (key, ref) => `/projects/${key}/debug/${ref}`,
}

/** The name of a source, and where it can be opened. */
export function originLink(
  projectKey: string,
  { type, name, ref }: MemoryOrigin,
): { text: string; href: string | null } {
  if (name === null) return { text: GONE[type], href: null }
  const text = type === 'run' ? `a run of ${name}` : type === 'chat' ? `the chat ${name}` : name
  return { text, href: (ref !== null && PATHS[type]?.(projectKey, ref)) || null }
}

/** Such as "1,200 of 8,000 characters". */
export const roomText = ({ used, max }: { used: number; max: number }) => `${number(used)} of ${number(max)} characters`
