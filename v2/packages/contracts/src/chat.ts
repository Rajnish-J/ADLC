// Chat: the conversations a person has with the assistants. A session is private to the person who started it, and its
// messages have the shape the AI client sends to the model.
import { z } from 'zod'
import { CreateAgentInputSchema, CreateSkillInputSchema, CreateWorkflowInputSchema } from './catalog.js'
import { PersonalMemorySchema } from './personalMemory.js'
import { CreateProjectInputSchema, ProjectSchema } from './projects.js'
import { CreateStoryInputSchema } from './stories.js'
import { CreateTaskInputSchema } from './tasks.js'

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

/**
 * `normal`: the assistant looks things up on its own, and asks before it changes something. `ask`: it also asks before it
 * looks something up. `chat`: it has no tools. A change waits for an approval in every mode.
 */
export const CHAT_MODES = ['normal', 'ask', 'chat'] as const
export const ChatModeSchema = z.enum(CHAT_MODES)
export type ChatMode = z.infer<typeof ChatModeSchema>

export const CHAT_ATTACHMENT_KINDS = ['agent', 'skill', 'mcp', 'tool'] as const
export const ChatAttachmentKindSchema = z.enum(CHAT_ATTACHMENT_KINDS)
export type ChatAttachmentKind = z.infer<typeof ChatAttachmentKindSchema>

/** What a person attaches to a chat. */
export const ChatAttachmentInputSchema = z.strictObject({
  kind: ChatAttachmentKindSchema,
  /** The id of the agent, skill or MCP server, or the name of the tool. */
  id: z.string().min(1).max(200),
})
export type ChatAttachmentInput = z.infer<typeof ChatAttachmentInputSchema>

/** What is attached to a chat. Its name is kept, so that a person knows what is missing when it is gone. */
export const ChatAttachmentSchema = z.object({ ...ChatAttachmentInputSchema.shape, name: z.string() })
export type ChatAttachment = z.infer<typeof ChatAttachmentSchema>

export const ChatSessionSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  /** The assistant picked last. */
  assistant: ChatAssistantSchema,
  /** The project the conversation is about. Null for none, or once the project is deleted. */
  projectId: z.uuid().nullable(),
  /** The model the person picked. Null for the default one. */
  model: z.string().nullable(),
  mode: ChatModeSchema,
  /** In the order they were attached. */
  attachments: z.array(ChatAttachmentSchema),
  /** Whether only the tools that a message needs are offered when there are many. Otherwise all of them are. */
  selectTools: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  archivedAt: z.iso.datetime().nullable(),
  /** Since when it stays at the top of the list. Null when it does not. */
  pinnedAt: z.iso.datetime().nullable(),
})
export type ChatSession = z.infer<typeof ChatSessionSchema>

/** What one request to a model took. It is `usage` in the metadata of the assistant message that came out of it. */
export const ChatUsageSchema = z.object({
  /** The model, as GET /ai/models names it. */
  model: z.string(),
  /** Left out when the provider does not say. */
  promptTokens: z.int().nonnegative().optional(),
  completionTokens: z.int().nonnegative().optional(),
  ms: z.int().nonnegative(),
})
export type ChatUsage = z.infer<typeof ChatUsageSchema>

/** Which tools were picked for an answer. It is `selection` in the metadata of its first assistant message. */
export const ChatSelectionSchema = z.object({
  /** `words`: the words of the message were clear. `model`: a model picked. `none`: it did not work, so all are offered. */
  by: z.enum(['words', 'model', 'none']),
  picked: z.array(z.object({ name: z.string(), label: z.string() })),
  /** How many there were to pick from. Attached tools and those of every chat are always offered, and not counted. */
  total: z.int().nonnegative(),
  reason: z.string(),
  ms: z.int().nonnegative(),
  /** What the model took. It counts for the answer. */
  usage: ChatUsageSchema.optional(),
})
export type ChatSelection = z.infer<typeof ChatSelectionSchema>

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
const attachments = z
  .array(ChatAttachmentInputSchema)
  .max(20, 'Attach 20 things at most.')
  .refine(
    (list) => new Set(list.map(({ kind, id }) => `${kind} ${id}`)).size === list.length,
    'Attach each thing once.',
  )
  .refine((list) => list.filter(({ kind }) => kind === 'agent').length <= 1, 'Attach one agent at most.')

export const CreateChatSessionInputSchema = z.strictObject({
  title: title.default(DEFAULT_CHAT_TITLE),
  assistant: ChatAssistantSchema.default('default'),
  projectId: z.uuid().nullable().default(null),
  model: model.nullable().default(null),
  mode: ChatModeSchema.default('normal'),
  attachments: attachments.default([]),
  selectTools: z.boolean().default(true),
})
export type CreateChatSessionInput = z.input<typeof CreateChatSessionInputSchema>

/** Fields that are left out do not change. */
export const UpdateChatSessionInputSchema = z.strictObject({
  title: title.optional(),
  assistant: ChatAssistantSchema.optional(),
  projectId: z.uuid().nullable().optional(),
  model: model.nullable().optional(),
  mode: ChatModeSchema.optional(),
  /** Replaces the whole list. */
  attachments: attachments.optional(),
  selectTools: z.boolean().optional(),
  archived: z.boolean().optional(),
  pinned: z.boolean().optional(),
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

// Drafts: new things an assistant prepares. Only the person creates them, with Review and submit.

export const DRAFT_KINDS = ['project', 'workflow', 'agent', 'skill', 'stories'] as const
export const DraftKindSchema = z.enum(DRAFT_KINDS)
export type DraftKind = z.infer<typeof DraftKindSchema>

/** New stories, each with its tasks. */
export const StoriesDraftSchema = z.strictObject({
  stories: z
    .array(
      CreateStoryInputSchema.extend({
        tasks: z
          .array(CreateTaskInputSchema.pick({ title: true, description: true }))
          .max(30)
          .default([]),
      }),
    )
    .min(1)
    .max(20),
})
export type StoriesDraft = z.infer<typeof StoriesDraftSchema>

/** What the data of a draft must look like before it can be submitted. */
export const DRAFT_SCHEMAS = {
  project: CreateProjectInputSchema,
  workflow: CreateWorkflowInputSchema,
  agent: CreateAgentInputSchema,
  skill: CreateSkillInputSchema,
  stories: StoriesDraftSchema,
} as const satisfies Record<DraftKind, z.ZodType>

/** `submitting` while the things in it are being created. */
export const DRAFT_STATUSES = ['open', 'submitting', 'submitted', 'discarded'] as const
export const DraftStatusSchema = z.enum(DRAFT_STATUSES)
export type DraftStatus = z.infer<typeof DraftStatusSchema>

/** What submitting a draft created. */
export const DraftResultSchema = z.object({
  projectKey: z.string(),
  created: z.array(z.object({ id: z.uuid(), label: z.string() })),
  /** What could not be created along with it, such as a task. */
  warnings: z.array(z.string()),
})
export type DraftResult = z.infer<typeof DraftResultSchema>

/** How long the data of a draft may be, written as JSON. */
export const DRAFT_MAX_LENGTH = 200_000

export const ChatDraftSchema = z.object({
  id: z.uuid(),
  sessionId: z.uuid(),
  kind: DraftKindSchema,
  /** The project it is for. Null for a new project, and once the project is deleted. */
  projectId: z.uuid().nullable(),
  /** May be unfinished. `problems` says what is missing. */
  data: z.record(z.string(), z.unknown()),
  /** Why it cannot be submitted yet. Empty when it can. */
  problems: z.array(z.string()),
  /** Goes up with every change. */
  version: z.int().positive(),
  status: DraftStatusSchema,
  /** Null until it is submitted. */
  result: DraftResultSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type ChatDraft = z.infer<typeof ChatDraftSchema>

const version = z.int().positive()

/** The body of PATCH /chat/drafts/:id: the person's own edit. It replaces the data. */
export const UpdateChatDraftInputSchema = z.strictObject({
  /** The version the edit is based on. An edit of an older version is refused. */
  version,
  data: z.record(z.string(), z.unknown()),
})
export type UpdateChatDraftInput = z.infer<typeof UpdateChatDraftInputSchema>

/** The body of POST /chat/drafts/:id/submit. */
export const SubmitChatDraftInputSchema = z.strictObject({
  /** The version the person reviewed. If the draft changed since, nothing is created. */
  version,
})
export type SubmitChatDraftInput = z.infer<typeof SubmitChatDraftInputSchema>

// Assistants and their tools.

/**
 * `read` looks something up, `draft` changes only the draft of the chat, `remember` only what is remembered for the
 * person, and `write` waits for a person's approval.
 */
export const CHAT_TOOL_ACCESS = ['read', 'draft', 'remember', 'write'] as const
export const ChatToolAccessSchema = z.enum(CHAT_TOOL_ACCESS)
export type ChatToolAccess = z.infer<typeof ChatToolAccessSchema>

export const ChatToolInfoSchema = z.object({
  name: z.string(),
  label: z.string(),
  access: ChatToolAccessSchema,
  /** Whether the caller can use it in this project. */
  available: z.boolean(),
  /** Why not. Null when it is available. */
  reason: z.string().nullable(),
})
export type ChatToolInfo = z.infer<typeof ChatToolInfoSchema>

export const ChatAssistantInfoSchema = z.object({
  name: ChatAssistantSchema,
  label: z.string(),
  description: z.string(),
  /** What it drafts, or null for nothing. */
  draft: DraftKindSchema.nullable(),
  tools: z.array(ChatToolInfoSchema),
})
export type ChatAssistantInfo = z.infer<typeof ChatAssistantInfoSchema>

/** The query of GET /chat/assistants. */
export const ChatAssistantsQuerySchema = z.strictObject({
  /** The key of the project to check the tools for. */
  project: z.string().trim().min(1).max(20).optional(),
})
export type ChatAssistantsQuery = z.infer<typeof ChatAssistantsQuerySchema>

/** The answer of GET /chat/assistants. */
export const ChatAssistantListSchema = z.object({ assistants: z.array(ChatAssistantInfoSchema) })
export type ChatAssistantList = z.infer<typeof ChatAssistantListSchema>

// Attaching.

/** Something that can be attached to a chat. */
export const ChatOptionSchema = z.object({
  ...ChatAttachmentSchema.shape,
  /** What tells it apart from others with the same name, such as its slug or server. */
  hint: z.string(),
  description: z.string(),
})
export type ChatOption = z.infer<typeof ChatOptionSchema>

/** The answer of GET /chat/options: agents, skills, MCP servers and tools, in this order. */
export const ChatOptionListSchema = z.object({ options: z.array(ChatOptionSchema) })
export type ChatOptionList = z.infer<typeof ChatOptionListSchema>

/** Something attached that is left out of the answers, and why. */
export const ChatLeftOutSchema = z.object({ ...ChatAttachmentInputSchema.shape, problem: z.string() })
export type ChatLeftOut = z.infer<typeof ChatLeftOutSchema>

// Approval cards.

/**
 * Something an assistant wants to do. It happens only when the person approves it. In the mode `ask`, that is also a tool
 * that only looks something up.
 */
export const ApprovalCardSchema = z.object({
  callId: z.string().min(1),
  tool: z.string(),
  /** The name of the action, for the card. */
  label: z.string(),
  access: ChatToolAccessSchema,
  /** The MCP server that gets the input. Null for a tool of the platform. */
  server: z.string().nullable(),
  /** Exactly what will be done. */
  input: z.record(z.string(), z.unknown()),
  /** The project it happens in. Null when no project is picked for the chat. */
  projectKey: ProjectSchema.shape.key.nullable(),
  /** After this it can only be rejected. */
  expiresAt: z.iso.datetime(),
  /** Proves that the API made this card for this person and this input. Send it back with the answer. */
  signature: z.string().min(1),
})
export type ApprovalCard = z.infer<typeof ApprovalCardSchema>

/** The body of POST /chat/sessions/:id/approvals. */
export const AnswerApprovalInputSchema = z.strictObject({
  callId: z.string().min(1).max(500),
  signature: z.string().min(1).max(500),
  approved: z.boolean(),
  /** Why it is rejected, for the assistant. */
  reason: z.string().trim().min(1).max(500).optional(),
})
export type AnswerApprovalInput = z.infer<typeof AnswerApprovalInputSchema>

/** The body of POST /chat/sessions/:id/turns. A new message rejects the cards that are still open. */
export const ChatTurnInputSchema = z.strictObject({ content: z.string().trim().min(1).max(20_000) })
export type ChatTurnInput = z.infer<typeof ChatTurnInputSchema>

/** What the person thinks of one answer. Only they see it. */
export const ChatRatingSchema = z.object({
  /** The assistant message. */
  messageId: z.uuid(),
  rating: z.enum(['up', 'down']),
  /** What to do better. The following answers in this chat get it. Only with a thumbs-down. */
  note: z.string().nullable(),
})
export type ChatRating = z.infer<typeof ChatRatingSchema>

/** The body of PUT /chat/sessions/:id/messages/:messageId/rating. It replaces what was said before. */
export const RateChatMessageInputSchema = z
  .strictObject({
    rating: z.enum(['up', 'down']),
    note: z.string().trim().max(500).nullable().default(null),
  })
  .refine(({ rating, note }) => rating === 'down' || !note, { path: ['note'], message: 'A note needs a thumbs-down.' })
export type RateChatMessageInput = z.input<typeof RateChatMessageInputSchema>

/** The answer of GET /chat/sessions. */
export const ChatSessionListSchema = z.object({
  /** The pinned ones, then the last used first. Without archived ones. */
  sessions: z.array(ChatSessionSchema),
})
export type ChatSessionList = z.infer<typeof ChatSessionListSchema>

/** The answer of GET /chat/sessions/:id. */
export const ChatSessionDetailSchema = z.object({
  session: ChatSessionSchema,
  messages: z.array(ChatSessionMessageSchema),
  /** Newest first. */
  drafts: z.array(ChatDraftSchema),
  /** The cards that wait for an answer. */
  approvals: z.array(ApprovalCardSchema),
  ratings: z.array(ChatRatingSchema),
  /** What was remembered in this chat and is still there. */
  remembered: z.array(PersonalMemorySchema),
  /** What is attached and cannot be used now. */
  leftOut: z.array(ChatLeftOutSchema),
})
export type ChatSessionDetail = z.infer<typeof ChatSessionDetailSchema>

/**
 * Why an answer ended: it is complete, it waits for the person to answer cards, or the assistant used all the steps it
 * has for one answer.
 */
export const CHAT_END_REASONS = ['complete', 'awaiting_approval', 'step_limit'] as const

/** One event of the stream that answers a turn or an approval, sent as the `data` of a server-sent event. */
export const ChatStreamEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  /** Something the person should know about the answer, such as an attached agent that is gone. */
  z.object({ type: z.literal('note'), text: z.string() }),
  /** Before the first text, when there are many tools. */
  z.object({ type: z.literal('selection'), selection: ChatSelectionSchema }),
  z.object({
    type: z.literal('tool_call'),
    callId: z.string(),
    tool: z.string(),
    label: z.string(),
    /** The JSON text the model wrote. */
    arguments: z.string().optional(),
  }),
  z.object({
    type: z.literal('tool_result'),
    callId: z.string(),
    tool: z.string(),
    ok: z.boolean(),
    /** What the model gets to read, and how long the tool took. */
    content: z.string().optional(),
    ms: z.int().nonnegative().optional(),
  }),
  z.object({ type: z.literal('approval_required'), card: ApprovalCardSchema }),
  z.object({ type: z.literal('draft'), draft: ChatDraftSchema }),
  z.object({ type: z.literal('done'), reason: z.enum(CHAT_END_REASONS) }),
  z.object({ type: z.literal('error'), error: z.string(), message: z.string() }),
])
export type ChatStreamEvent = z.infer<typeof ChatStreamEventSchema>
