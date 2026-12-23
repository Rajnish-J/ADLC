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

/** Where a change came from. */
export const AUDIT_CLIENTS = ['web', 'extension', 'api'] as const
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
