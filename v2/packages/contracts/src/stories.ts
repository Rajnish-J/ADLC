// Stories: the work a team plans, and the rules for moving a story through its statuses.
import { z } from 'zod'
import { UserSchema } from './identity.js'
import { StoryExternalLinkSchema } from './tasks.js'

export const STORY_STATUSES = ['draft', 'ready', 'in_progress', 'in_review', 'done'] as const
export const StoryStatusSchema = z.enum(STORY_STATUSES)
export type StoryStatus = z.infer<typeof StoryStatusSchema>

/** Most urgent first. The database sorts in the same order. */
export const STORY_PRIORITIES = ['critical', 'high', 'medium', 'low'] as const
export const StoryPrioritySchema = z.enum(STORY_PRIORITIES)
export type StoryPriority = z.infer<typeof StoryPrioritySchema>

export interface StoryTransition {
  from: StoryStatus
  to: StoryStatus
  /** The name of the action, for a button. */
  label: string
  /** `lead`: only someone who may assign stories. `assignee`: also the person the story is assigned to. */
  by: 'lead' | 'assignee'
}

/** Every allowed move. Any other move is refused. */
export const STORY_TRANSITIONS: readonly StoryTransition[] = [
  { from: 'draft', to: 'ready', label: 'Mark ready', by: 'lead' },
  { from: 'ready', to: 'draft', label: 'Back to draft', by: 'lead' },
  { from: 'ready', to: 'in_progress', label: 'Start', by: 'assignee' },
  { from: 'in_progress', to: 'ready', label: 'Stop work', by: 'assignee' },
  { from: 'in_progress', to: 'in_review', label: 'Send for review', by: 'assignee' },
  { from: 'in_review', to: 'in_progress', label: 'Back to in progress', by: 'assignee' },
  { from: 'in_review', to: 'done', label: 'Mark done', by: 'lead' },
  { from: 'done', to: 'in_progress', label: 'Reopen', by: 'lead' },
]

/** The transition between two statuses, or undefined when the move is not allowed. */
export function findTransition(from: StoryStatus, to: StoryStatus): StoryTransition | undefined {
  return STORY_TRANSITIONS.find((transition) => transition.from === from && transition.to === to)
}

/** The name people use for a story, for example DEMO-42. */
export function storyKey(projectKey: string, number: number): string {
  return `${projectKey}-${number}`
}

export const MAX_STORY_LABELS = 10
export const MAX_LABEL_LENGTH = 32

/** Turns "Needs Migration" into "needs-migration", so that one label is never written in two ways. */
const LabelInputSchema = z
  .string()
  .transform((label) =>
    label
      .trim()
      .toLowerCase()
      .replace(/[\s,-]+/g, '-')
      .replace(/^-|-$/g, ''),
  )
  .pipe(z.string().min(1).max(MAX_LABEL_LENGTH))

const LabelsInputSchema = z
  .array(LabelInputSchema)
  .transform((labels) => [...new Set(labels)])
  .pipe(z.array(z.string()).max(MAX_STORY_LABELS))

export const AcceptanceCriterionSchema = z.object({
  /** Unique within the story. */
  id: z.string().min(1).max(100),
  text: z.string().trim().min(1).max(500),
  met: z.boolean(),
})
export type AcceptanceCriterion = z.infer<typeof AcceptanceCriterionSchema>

export const StorySchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  /** For example DEMO-42. */
  key: z.string(),
  /** Unique within the project, and never used again after a story is deleted. */
  number: z.int().positive(),
  title: z.string(),
  description: z.string(),
  status: StoryStatusSchema,
  priority: StoryPrioritySchema,
  assignee: UserSchema.nullable(),
  labels: z.array(z.string()),
  acceptanceCriteria: z.array(AcceptanceCriterionSchema),
  /** A blocked story stays in its column. */
  isBlocked: z.boolean(),
  blockedReason: z.string().nullable(),
  /** A calendar date, for example 2026-12-31. */
  dueDate: z.iso.date().nullable(),
  /** The order of the cards in a column, lowest first. Equal ranks are ordered by number. */
  rank: z.number(),
  /** Goes up with every change. */
  version: z.int().positive(),
  /** Null once the user is deleted. */
  createdBy: UserSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type Story = z.infer<typeof StorySchema>

const title = z.string().trim().min(1).max(200)
const description = z.string().trim().max(10_000)

export const CreateStoryInputSchema = z.strictObject({
  title,
  description: description.default(''),
  /** The text of each criterion. */
  acceptanceCriteria: z.array(AcceptanceCriterionSchema.shape.text).max(30).default([]),
  status: z.enum(['draft', 'ready']).default('draft'),
  priority: StoryPrioritySchema.default('medium'),
  labels: LabelsInputSchema.default([]),
  dueDate: z.iso.date().nullable().default(null),
})
export type CreateStoryInput = z.input<typeof CreateStoryInputSchema>

/** Fields that are left out do not change. The status changes through a transition. */
export const UpdateStoryInputSchema = z
  .strictObject({
    /** The version the edit is based on. The API refuses an edit of an older version. */
    version: z.int().positive(),
    title: title.optional(),
    description: description.optional(),
    acceptanceCriteria: z.array(AcceptanceCriterionSchema).max(30).optional(),
    priority: StoryPrioritySchema.optional(),
    labels: LabelsInputSchema.optional(),
    isBlocked: z.boolean().optional(),
    blockedReason: z.string().trim().min(1).max(500).nullable().optional(),
    dueDate: z.iso.date().nullable().optional(),
  })
  .refine((input) => !(input.isBlocked === false && input.blockedReason), {
    message: 'Only a blocked story has a reason.',
    path: ['blockedReason'],
  })
export type UpdateStoryInput = z.input<typeof UpdateStoryInputSchema>

export const TransitionStoryInputSchema = z.strictObject({
  version: z.int().positive(),
  to: StoryStatusSchema,
})
export type TransitionStoryInput = z.infer<typeof TransitionStoryInputSchema>

/** The answer of GET /projects/:key/stories and of GET /me/stories. */
export const StoryListSchema = z.object({
  /** By rank, then number. GET /me/stories orders by project key first. */
  stories: z.array(StorySchema),
})
export type StoryList = z.infer<typeof StoryListSchema>

/** The answer of GET /projects/:key/stories/:number. */
export const StoryDetailsSchema = z.object({
  story: StorySchema,
  /** The issues linked to the story, oldest first. */
  links: z.array(StoryExternalLinkSchema),
})
export type StoryDetails = z.infer<typeof StoryDetailsSchema>

/**
 * The body of POST /projects/:key/stories/:number/assign. Assigning a ready story starts it, and unassigning a story
 * in progress makes it ready again.
 */
export const AssignStoryInputSchema = z.strictObject({
  version: z.int().positive(),
  /** A member of the project who is not a viewer. Null unassigns. */
  assigneeId: z.uuid().nullable(),
})
export type AssignStoryInput = z.infer<typeof AssignStoryInputSchema>

/** The body of POST /projects/:key/stories/:number/move: a card dropped on the board. */
export const MoveStoryInputSchema = z.strictObject({
  /** The column it was dropped into. */
  to: StoryStatusSchema,
  /** The id of the story it was dropped after. */
  afterId: z.uuid().optional(),
  /** The id of the story it was dropped before. Used when `afterId` is left out or no longer in the column. */
  beforeId: z.uuid().optional(),
})
export type MoveStoryInput = z.infer<typeof MoveStoryInputSchema>
