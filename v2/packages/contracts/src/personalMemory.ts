// What assistants remember for one person. Only that person ever sees it: it is stored apart from the memory of a
// project (memory.ts), so that no list, search or agent of a project can reach it.
import { z } from 'zod'

/** `personal` is used in all chats of the person, in every project. `conversation` is used in one chat only. */
export const PERSONAL_MEMORY_LEVELS = ['personal', 'conversation'] as const
export const PersonalMemoryLevelSchema = z.enum(PERSONAL_MEMORY_LEVELS)
export type PersonalMemoryLevel = z.infer<typeof PersonalMemoryLevelSchema>

export const MAX_PERSONAL_MEMORY_CHARS = 1_000
/** How many items a person can have for all their chats, and how many for each chat. */
export const MAX_PERSONAL_MEMORIES = 200

export const ChatRefSchema = z.object({ id: z.uuid(), title: z.string() })
export type ChatRef = z.infer<typeof ChatRefSchema>

export const PersonalMemorySchema = z.object({
  id: z.uuid(),
  level: PersonalMemoryLevelSchema,
  text: z.string(),
  /** Pinned items go first when there is more than fits. */
  pinned: z.boolean(),
  /** Written by the person, or remembered by an assistant. */
  source: z.enum(['manual', 'chat']),
  /** The chat it was remembered in. For a conversation item, that is also where it is used. Null when it is gone. */
  chat: ChatRefSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type PersonalMemory = z.infer<typeof PersonalMemorySchema>

/** The answer of GET /me/memory: the pinned items, then the newest first. */
export const PersonalMemoryListSchema = z.object({ items: z.array(PersonalMemorySchema) })
export type PersonalMemoryList = z.infer<typeof PersonalMemoryListSchema>

export const PersonalMemoryTextSchema = z.string().trim().min(1).max(MAX_PERSONAL_MEMORY_CHARS)

/** The body of POST /me/memory. What a person writes here is for all their chats. */
export const CreatePersonalMemoryInputSchema = z.strictObject({
  text: PersonalMemoryTextSchema,
  pinned: z.boolean().default(false),
})
export type CreatePersonalMemoryInput = z.input<typeof CreatePersonalMemoryInputSchema>

/** The body of PATCH /me/memory/:id. Fields that are left out do not change. */
export const UpdatePersonalMemoryInputSchema = z
  .strictObject({ text: PersonalMemoryTextSchema.optional(), pinned: z.boolean().optional() })
  .refine((input) => Object.values(input).some((value) => value !== undefined), { message: 'Say what to change.' })
export type UpdatePersonalMemoryInput = z.input<typeof UpdatePersonalMemoryInputSchema>

/** What the tool `remember` gives back, in the `result` of its tool message. */
export const RememberedSchema = z.object({
  remembered: z.object({ id: z.uuid(), level: PersonalMemoryLevelSchema, text: z.string() }),
})
export type Remembered = z.infer<typeof RememberedSchema>['remembered']
