// Chat: the conversations a person has with the assistants. A session is private to the person who started it, and its
// messages have the shape the AI client sends to the model.
import { z } from 'zod'

export const CHAT_ROLES = ['user', 'assistant', 'tool'] as const
export const ChatRoleSchema = z.enum(CHAT_ROLES)
export type ChatRole = z.infer<typeof ChatRoleSchema>

export const CHAT_ASSISTANTS = [
  'default',
  'workflows',
  'projects',
  'agents',
  'skills',
  'stories',
  'memory',
  'runs',
  'portfolio',
  'repos',
] as const
export const ChatAssistantSchema = z.enum(CHAT_ASSISTANTS)
export type ChatAssistant = z.infer<typeof ChatAssistantSchema>

export const DEFAULT_CHAT_TITLE = 'New chat'

/** A call the model made. `arguments` is the JSON text it wrote, which is not checked here. */
export const ChatToolCallSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  arguments: z.string(),
})
export type ChatToolCall = z.infer<typeof ChatToolCallSchema>

export const ChatSessionSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  /** The assistant picked last. */
  assistant: ChatAssistantSchema,
  /** The project the conversation is about. Null for none, or once the project is deleted. */
  projectId: z.uuid().nullable(),
  /** The model the person picked. Null for the default one. */
  model: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  archivedAt: z.iso.datetime().nullable(),
})
export type ChatSession = z.infer<typeof ChatSessionSchema>

/** What a client shows or a tool needs beyond the text, such as a card waiting for an answer. */
const metadata = z.record(z.string(), z.unknown())

export const ChatSessionMessageSchema = z.object({
  id: z.uuid(),
  sessionId: z.uuid(),
  /** The position in the session, from 1. */
  seq: z.int().positive(),
  role: ChatRoleSchema,
  content: z.string(),
  /** The calls of an assistant message. Empty for other messages. */
  toolCalls: z.array(ChatToolCallSchema),
  /** The call a tool message answers. Null for other messages. */
  toolCallId: z.string().nullable(),
  metadata: metadata.nullable(),
  createdAt: z.iso.datetime(),
})
export type ChatSessionMessage = z.infer<typeof ChatSessionMessageSchema>

const title = z.string().trim().min(1).max(200)
const model = z.string().trim().min(1).max(200)

export const CreateChatSessionInputSchema = z.strictObject({
  title: title.default(DEFAULT_CHAT_TITLE),
  assistant: ChatAssistantSchema.default('default'),
  projectId: z.uuid().nullable().default(null),
  model: model.nullable().default(null),
})
export type CreateChatSessionInput = z.input<typeof CreateChatSessionInputSchema>

/** Fields that are left out do not change. */
export const UpdateChatSessionInputSchema = z.strictObject({
  title: title.optional(),
  assistant: ChatAssistantSchema.optional(),
  projectId: z.uuid().nullable().optional(),
  model: model.nullable().optional(),
  archived: z.boolean().optional(),
})
export type UpdateChatSessionInput = z.input<typeof UpdateChatSessionInputSchema>

export const AppendChatMessageSchema = z.discriminatedUnion('role', [
  z.strictObject({ role: z.literal('user'), content: z.string(), metadata: metadata.optional() }),
  z.strictObject({
    role: z.literal('assistant'),
    content: z.string(),
    toolCalls: z.array(ChatToolCallSchema).optional(),
    metadata: metadata.optional(),
  }),
  z.strictObject({
    role: z.literal('tool'),
    content: z.string(),
    toolCallId: z.string().min(1),
    metadata: metadata.optional(),
  }),
])
export type AppendChatMessage = z.input<typeof AppendChatMessageSchema>
