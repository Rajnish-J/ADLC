// Memory: what a team and its agents learn about a story or a project, kept so that later work can find it again.
// A story item belongs to one story. A project item is shared by the whole project and may name the story it came from.
import { z } from 'zod'

export const MEMORY_SCOPES = ['story', 'project'] as const
export const MemoryScopeSchema = z.enum(MEMORY_SCOPES)
export type MemoryScope = z.infer<typeof MemoryScopeSchema>

export const MEMORY_KINDS = ['note', 'decision', 'convention', 'learning', 'summary'] as const
export const MemoryKindSchema = z.enum(MEMORY_KINDS)
export type MemoryKind = z.infer<typeof MemoryKindSchema>

/** A proposed item waits for a lead to accept or reject it. Archived items are kept but no longer given to agents. */
export const MEMORY_STATUSES = ['proposed', 'accepted', 'rejected', 'archived'] as const
export const MemoryStatusSchema = z.enum(MEMORY_STATUSES)
export type MemoryStatus = z.infer<typeof MemoryStatusSchema>

/**
 * Where an item came from: written by a person, captured from an agent run, the summary written when a story is
 * done, promoted from a story item, the project profile, or learned when a failure was solved.
 */
export const MEMORY_SOURCES = ['manual', 'run', 'story_done', 'promotion', 'profile', 'debug'] as const
export const MemorySourceSchema = z.enum(MEMORY_SOURCES)
export type MemorySource = z.infer<typeof MemorySourceSchema>

/**
 * The length of every stored embedding vector. The database column has this size, so the model in
 * `AI_EMBEDDING_MODEL` must return vectors of exactly this length (1536 fits OpenAI text-embedding-3-small).
 *
 * To change it: change this number, run `npm run db:generate -w @adlc/api` and commit the migration, then embed every
 * memory item again with `npm run memory:reindex`. The migration has to drop the old vectors (and their model, hash and
 * time), because vectors of two sizes cannot be compared.
 */
export const EMBEDDING_DIMENSIONS = 1536

export const MAX_MEMORY_TAGS = 10
export const MAX_MEMORY_FILE_REFS = 20

/** A place in the repository that an item is about. */
export const FileRefSchema = z
  .strictObject({
    path: z.string().trim().min(1).max(500),
    startLine: z.int().positive().optional(),
    endLine: z.int().positive().optional(),
  })
  .refine((ref) => ref.startLine === undefined || ref.endLine === undefined || ref.startLine <= ref.endLine, {
    message: 'The first line comes before the last.',
    path: ['endLine'],
  })
export type FileRef = z.infer<typeof FileRefSchema>

export const MemoryItemSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  scope: MemoryScopeSchema,
  /** The story a story item belongs to, or the story a project item came from. Null once that story is deleted. */
  storyId: z.uuid().nullable(),
  kind: MemoryKindSchema,
  status: MemoryStatusSchema,
  title: z.string(),
  content: z.string(),
  tags: z.array(z.string()),
  /** A pinned project item is always given to agents. */
  pinned: z.boolean(),
  fileRefs: z.array(FileRefSchema),
  source: MemorySourceSchema,
  /** What a captured item was captured from, so that the same thing is never captured twice. */
  sourceRef: z.string().nullable(),
  /** The story item this project item was promoted from. */
  promotedFromId: z.uuid().nullable(),
  /** The agent run that wrote the item. */
  runId: z.uuid().nullable(),
  /** Null when the platform wrote it, or once the user is deleted. */
  createdById: z.uuid().nullable(),
  decidedById: z.uuid().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  decisionComment: z.string().nullable(),
  /** The model that embedded the item. Null until it is embedded; semantic search skips it until then. */
  embeddingModel: z.string().nullable(),
  embeddedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type MemoryItem = z.infer<typeof MemoryItemSchema>

const title = z.string().trim().min(1).max(200)
const content = z.string().trim().max(20_000)
const tags = z.array(z.string().trim().toLowerCase().min(1).max(40)).max(MAX_MEMORY_TAGS)
const fileRefs = z.array(FileRefSchema).max(MAX_MEMORY_FILE_REFS)

export const CreateMemoryInputSchema = z
  .strictObject({
    scope: MemoryScopeSchema.default('project'),
    /** Required for a story item. */
    storyId: z.uuid().optional(),
    kind: MemoryKindSchema.default('note'),
    title,
    content: content.default(''),
    tags: tags.default([]),
    fileRefs: fileRefs.default([]),
    /** Project items only. */
    pinned: z.boolean().default(false),
    /** The agent run writing the item. */
    runId: z.uuid().optional(),
  })
  .refine((input) => input.scope === 'project' || input.storyId !== undefined, {
    message: 'A story item needs its story.',
    path: ['storyId'],
  })
  .refine((input) => input.scope === 'project' || !input.pinned, {
    message: 'Only a project item can be pinned.',
    path: ['pinned'],
  })
export type CreateMemoryInput = z.input<typeof CreateMemoryInputSchema>

/** Fields that are left out do not change. */
export const UpdateMemoryInputSchema = z.strictObject({
  kind: MemoryKindSchema.optional(),
  title: title.optional(),
  content: content.optional(),
  tags: tags.optional(),
  fileRefs: fileRefs.optional(),
  pinned: z.boolean().optional(),
})
export type UpdateMemoryInput = z.input<typeof UpdateMemoryInputSchema>

/** The body of POST /projects/:key/memory/:id/decision. Only a proposed item can be decided. */
export const DecideMemoryInputSchema = z.strictObject({
  /** False rejects it. */
  accepted: z.boolean(),
  /** Why. It is kept on the item. */
  comment: z.string().trim().max(2_000).optional(),
})
export type DecideMemoryInput = z.infer<typeof DecideMemoryInputSchema>

/** The query of GET /projects/:key/memory. */
export const MemoryListQuerySchema = z.strictObject({
  scope: MemoryScopeSchema.optional(),
  storyId: z.uuid().optional(),
  kind: MemoryKindSchema.optional(),
  /** Accepted and proposed items when left out. */
  status: MemoryStatusSchema.optional(),
})
export type MemoryListQuery = z.infer<typeof MemoryListQuerySchema>

/** How a result was found: by meaning, by its words, or both. */
export const MEMORY_MATCHES = ['semantic', 'keyword', 'both'] as const
export const MemoryMatchSchema = z.enum(MEMORY_MATCHES)
export type MemoryMatch = z.infer<typeof MemoryMatchSchema>

export const MAX_MEMORY_SEARCH_RESULTS = 50

export const MemorySearchInputSchema = z.strictObject({
  q: z.string().trim().min(1).max(1_000),
  scope: MemoryScopeSchema.optional(),
  storyId: z.uuid().optional(),
  kind: MemoryKindSchema.optional(),
  /** Accepted and proposed items when left out. */
  status: MemoryStatusSchema.optional(),
  limit: z.int().min(1).max(MAX_MEMORY_SEARCH_RESULTS).default(20),
})
export type MemorySearchInput = z.input<typeof MemorySearchInputSchema>

/** The query of GET /projects/:key/memory/search. A query string holds text only, so `limit` is converted. */
export const MemorySearchQuerySchema = MemorySearchInputSchema.extend({
  limit: z.coerce.number().int().min(1).max(MAX_MEMORY_SEARCH_RESULTS).default(20),
})

export const MemorySearchResultSchema = z.object({
  /** Its `source` says where the item came from. */
  item: MemoryItemSchema,
  /** From 0 to 1, higher is better. It ranks the results of one search; do not compare it between searches. */
  score: z.number().min(0).max(1),
  match: MemoryMatchSchema,
})
export type MemorySearchResult = z.infer<typeof MemorySearchResultSchema>

export const MemorySearchSchema = z.object({
  /** `keyword` when no embedding model is set up or it could not be used. */
  mode: z.enum(['hybrid', 'keyword']),
  results: z.array(MemorySearchResultSchema),
})
export type MemorySearch = z.infer<typeof MemorySearchSchema>
