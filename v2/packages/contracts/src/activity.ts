// Two records of what happened. The activity of a story is for its team and is deleted with the story.
// The audit log covers the whole organization, and nothing in it is ever changed or deleted.
import { z } from 'zod'

export const STORY_ACTIVITY_KINDS = [
  'created',
  'updated',
  'status_changed',
  'assigned',
  'unassigned',
  'blocked',
  'unblocked',
  'task_added',
  'task_updated',
  'task_removed',
  'link_added',
  'link_removed',
  'run_started',
  'run_finished',
] as const
export const StoryActivityKindSchema = z.enum(STORY_ACTIVITY_KINDS)
export type StoryActivityKind = z.infer<typeof StoryActivityKindSchema>

export const StoryActivitySchema = z.object({
  id: z.int().positive(),
  storyId: z.uuid(),
  kind: StoryActivityKindSchema,
  /** Null when the platform did it, or once the user is deleted. */
  actorId: z.uuid().nullable(),
  /** What changed, for example the old and the new status. */
  data: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
})
export type StoryActivity = z.infer<typeof StoryActivitySchema>

/** Where a change came from. Those that end in `:chat` were made through an assistant, after a person approved them. */
export const AUDIT_CLIENTS = ['web', 'extension', 'api', 'web:chat', 'extension:chat', 'api:chat'] as const
export const AuditClientSchema = z.enum(AUDIT_CLIENTS)
export type AuditClient = z.infer<typeof AuditClientSchema>

export const AuditEntrySchema = z.object({
  id: z.int().positive(),
  orgId: z.uuid(),
  /** Null for a change outside a project. The project may no longer exist. */
  projectId: z.uuid().nullable(),
  /** Null when the platform did it. The user may no longer exist. */
  actorId: z.uuid().nullable(),
  /** For example story.updated. */
  action: z.string().min(1),
  /** The kind of thing that changed, for example story. */
  targetType: z.string().min(1),
  targetId: z.string().min(1),
  /** The changed values. Null when the change created the target. */
  before: z.record(z.string(), z.unknown()).nullable(),
  /** The changed values. Null when the change deleted the target. */
  after: z.record(z.string(), z.unknown()).nullable(),
  client: AuditClientSchema,
  createdAt: z.iso.datetime(),
})
export type AuditEntry = z.infer<typeof AuditEntrySchema>

/**
 * How a client that signs in with a personal access token says what it is, for example `extension`. It only labels
 * audit entries: the caller sets it, so it proves nothing.
 */
export const AUDIT_CLIENT_HEADER = 'x-adlc-client'

export const AUDIT_PAGE_SIZE = 50
export const AUDIT_PAGE_SIZE_MAX = 100

/** The query of GET /projects/:key/audit. */
export const AuditQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(AUDIT_PAGE_SIZE_MAX).default(AUDIT_PAGE_SIZE),
  /** The `nextCursor` of the page before this one. */
  before: z.coerce.number().int().positive().optional(),
  action: z.string().min(1).max(100).optional(),
  actorId: z.uuid().optional(),
  targetType: z.string().min(1).max(100).optional(),
})
export type AuditQuery = z.infer<typeof AuditQuerySchema>

/** The answer of GET /projects/:key/audit. */
export const AuditPageSchema = z.object({
  /** Newest first. */
  entries: z.array(AuditEntrySchema),
  /** The people the entries name. Someone who no longer exists is left out. */
  actors: z.array(z.object({ id: z.uuid(), displayName: z.string() })),
  /** Send it as `before` to get older entries. Null on the last page. */
  nextCursor: z.int().positive().nullable(),
})
export type AuditPage = z.infer<typeof AuditPageSchema>

export const ACTIVITY_PAGE_SIZE = 50
export const ACTIVITY_PAGE_SIZE_MAX = 100

/** The query of GET /projects/:key/stories/:number/activity. */
export const StoryActivityQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(ACTIVITY_PAGE_SIZE_MAX).default(ACTIVITY_PAGE_SIZE),
  /** The `nextCursor` of the page before this one. */
  before: z.coerce.number().int().positive().optional(),
})
export type StoryActivityQuery = z.infer<typeof StoryActivityQuerySchema>

/** The answer of GET /projects/:key/stories/:number/activity. */
export const StoryActivityPageSchema = z.object({
  /** Newest first. */
  entries: z.array(StoryActivitySchema),
  /** The people the entries name. Someone who no longer exists is left out. */
  actors: z.array(z.object({ id: z.uuid(), displayName: z.string() })),
  /** Send it as `before` to get older entries. Null on the last page. */
  nextCursor: z.int().positive().nullable(),
})
export type StoryActivityPage = z.infer<typeof StoryActivityPageSchema>
