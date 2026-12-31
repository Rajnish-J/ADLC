// Tasks, the parts of a story, and links to issues in another system.
import { z } from 'zod'
import { UserSchema } from './identity.js'

export const TASK_STATUSES = ['todo', 'in_progress', 'done'] as const
export const TaskStatusSchema = z.enum(TASK_STATUSES)
export type TaskStatus = z.infer<typeof TaskStatusSchema>

export const ISSUE_PROVIDERS = ['github'] as const
export const IssueProviderSchema = z.enum(ISSUE_PROVIDERS)
export type IssueProvider = z.infer<typeof IssueProviderSchema>

export const IssueLinkSchema = z.object({
  provider: IssueProviderSchema,
  /** For example octocat/hello-world#42. */
  issueId: z
    .string()
    .max(200)
    .regex(/^[\w.-]+\/[\w.-]+#[1-9]\d*$/),
  url: z.url({ protocol: /^https$/ }).max(2_000),
})
export type IssueLink = z.infer<typeof IssueLinkSchema>

export const ISSUE_STATES = ['open', 'closed'] as const
export const IssueStateSchema = z.enum(ISSUE_STATES)
export type IssueState = z.infer<typeof IssueStateSchema>

/** An issue linked to a story. Title and state are null until the first sync. */
export const StoryExternalLinkSchema = IssueLinkSchema.extend({
  storyId: z.uuid(),
  title: z.string().nullable(),
  state: IssueStateSchema.nullable(),
  syncedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
})
export type StoryExternalLink = z.infer<typeof StoryExternalLinkSchema>

export const StoryTaskSchema = z.object({
  id: z.uuid(),
  storyId: z.uuid(),
  /** Unique within the story, and never used again after a task is deleted. */
  number: z.int().positive(),
  title: z.string(),
  description: z.string(),
  status: TaskStatusSchema,
  assignee: UserSchema.nullable(),
  /** The issue this task stands for. */
  issue: IssueLinkSchema.nullable(),
  /** The order of the tasks, lowest first. Equal ranks are ordered by number. */
  rank: z.number(),
  /** Goes up with every change. */
  version: z.int().positive(),
  /** Null once the user is deleted. */
  createdBy: UserSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type StoryTask = z.infer<typeof StoryTaskSchema>

const title = z.string().trim().min(1).max(200)
const description = z.string().trim().max(10_000)

export const CreateTaskInputSchema = z.strictObject({
  title,
  description: description.default(''),
  assigneeId: z.uuid().nullable().default(null),
  issue: IssueLinkSchema.nullable().default(null),
})
export type CreateTaskInput = z.input<typeof CreateTaskInputSchema>

/** Fields that are left out do not change. */
export const UpdateTaskInputSchema = z.strictObject({
  /** The version the edit is based on. The API refuses an edit of an older version. */
  version: z.int().positive(),
  title: title.optional(),
  description: description.optional(),
  status: TaskStatusSchema.optional(),
  assigneeId: z.uuid().nullable().optional(),
  issue: IssueLinkSchema.nullable().optional(),
  rank: z.number().optional(),
})
export type UpdateTaskInput = z.input<typeof UpdateTaskInputSchema>

/** The answer of GET /projects/:key/stories/:number/tasks. */
export const TaskListSchema = z.object({
  /** By rank, then number. */
  tasks: z.array(StoryTaskSchema),
})
export type TaskList = z.infer<typeof TaskListSchema>

/** A task outside its story, with what is needed to name and open the story. */
export const MyTaskSchema = StoryTaskSchema.extend({
  projectKey: z.string(),
  /** For example DEMO-42. */
  storyKey: z.string(),
  storyNumber: z.int().positive(),
  storyTitle: z.string(),
})
export type MyTask = z.infer<typeof MyTaskSchema>

/** The answer of GET /me/tasks. */
export const MyTaskListSchema = z.object({
  /** By project key, then story number, then as in the story. */
  tasks: z.array(MyTaskSchema),
})
export type MyTaskList = z.infer<typeof MyTaskListSchema>

/** The body of POST /projects/:key/stories/:number/links. */
export const AddIssueLinkInputSchema = z.strictObject(IssueLinkSchema.shape)
export type AddIssueLinkInput = z.infer<typeof AddIssueLinkInputSchema>

/** The query of DELETE /projects/:key/stories/:number/links. */
export const RemoveIssueLinkQuerySchema = z.strictObject({
  provider: IssueProviderSchema,
  issueId: IssueLinkSchema.shape.issueId,
})
export type RemoveIssueLinkQuery = z.infer<typeof RemoveIssueLinkQuerySchema>
