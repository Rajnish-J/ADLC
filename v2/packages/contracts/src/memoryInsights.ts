// Where the memory of a project and of the person who looks comes from, what of it is used, and what an assistant is told.
import { z } from 'zod'
import { ChatAssistantSchema } from './chat.js'
import { MemoryKindSchema, MemoryStatusSchema } from './memory.js'

const count = z.int().min(0)

/** Two of a project, and two of one person. */
export const MEMORY_LEVELS = ['project', 'story', 'personal', 'conversation'] as const
export const MemoryLevelSchema = z.enum(MEMORY_LEVELS)
export type MemoryLevel = z.infer<typeof MemoryLevelSchema>

/**
 * `always`: every chat that it applies to gets it. `no_room`: it would be given, but what goes first fills the room.
 * `runs`: steps of runs got it. `never`: no run got it so far. `off`: it was rejected or archived.
 */
export const MEMORY_USES = ['always', 'no_room', 'runs', 'never', 'off'] as const
export const MemoryUseSchema = z.enum(MEMORY_USES)
export type MemoryUse = z.infer<typeof MemoryUseSchema>

/** After so many days without a change, an item counts as very old. */
export const OLD_MEMORY_DAYS = 180

export const MEMORY_ORIGINS = ['person', 'chat', 'story', 'run', 'debug'] as const
export const MemoryOriginSchema = z.object({
  type: z.enum(MEMORY_ORIGINS),
  /** Null when it was deleted, or when the person may not see it. */
  name: z.string().nullable(),
  /** For a link: the number of a story, or an id. Null when there is nothing to open. */
  ref: z.string().nullable(),
})
export type MemoryOrigin = z.infer<typeof MemoryOriginSchema>

export const MemoryInsightSchema = z.object({
  id: z.uuid(),
  level: MemoryLevelSchema,
  /** The title, or the text of an item of the person. */
  text: z.string(),
  /** Null for an item of the person, which has neither. */
  kind: MemoryKindSchema.nullable(),
  status: MemoryStatusSchema.nullable(),
  /** A source of the project (`MEMORY_SOURCES`), or `chat`. */
  source: z.string(),
  pinned: z.boolean(),
  use: MemoryUseSchema,
  /** How many runs got it. */
  runs: count,
  isOld: z.boolean(),
  /** Where it came from. The person who wrote it is the last one. */
  origins: z.array(MemoryOriginSchema),
  updatedAt: z.iso.datetime(),
})
export type MemoryInsight = z.infer<typeof MemoryInsightSchema>

const counts = z.array(z.object({ value: z.string(), count }))

/** `unused`: nobody gets it, or it has no room. `old`: nobody changed it for a long time. */
export const MEMORY_SHOWN = ['all', 'unused', 'old'] as const
export const MemoryShownSchema = z.enum(MEMORY_SHOWN)
export type MemoryShown = z.infer<typeof MemoryShownSchema>

/** The query of GET /projects/:key/memory/insights. */
export const MemoryInsightsQuerySchema = z.strictObject({
  show: MemoryShownSchema.default('all'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
})

export const MEMORY_INSIGHTS_PAGE = 50

/** The items of the project, and those of the person who asks. Never those of anyone else. */
export const MemoryInsightsSchema = z.object({
  /** Of everything. Values without an item are left out. Items of the person have no kind and no status. */
  counts: z.object({ level: counts, kind: counts, status: counts, source: counts }),
  /** How many items each choice of `show` has. */
  shown: z.object({ all: count, unused: count, old: count }),
  /** One page of them. The newest first, and for `old` the oldest first. */
  items: z.array(MemoryInsightSchema),
  /** The chats of the person about this project, for the preview. */
  chats: z.array(z.object({ id: z.uuid(), title: z.string(), assistant: ChatAssistantSchema })),
})
export type MemoryInsights = z.infer<typeof MemoryInsightsSchema>

/** The query of GET /projects/:key/memory/preview. Without a chat, it is for a new one. */
export const MemoryPreviewQuerySchema = z.strictObject({ chat: z.uuid().optional() })

/** `note` is what the person wrote with a thumb down in the chat. */
export const GIVEN_LEVELS = ['project', 'personal', 'conversation', 'note'] as const
export const GivenLevelSchema = z.enum(GIVEN_LEVELS)
export type GivenLevel = z.infer<typeof GivenLevelSchema>

/** What an assistant is told from memory, exactly as it reads it. Every assistant gets the same. */
export const MemoryPreviewSchema = z.object({
  /** Empty when there is none. */
  text: z.string(),
  levels: z.array(z.object({ level: GivenLevelSchema, used: count, max: count })),
  /** What did not fit, in the order it would have been given. */
  leftOut: z.array(z.object({ level: GivenLevelSchema, id: z.uuid(), text: z.string() })),
})
export type MemoryPreview = z.infer<typeof MemoryPreviewSchema>
