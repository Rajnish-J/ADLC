// Live events, sent over Server-Sent Events by GET /api/v1/events. They carry ids only, and clients fetch what changed.
// So a client that missed some events loads again when it reconnects, and never shows old data.
import { z } from 'zod'
import { PROJECT_KEY_PATTERN } from './projects.js'

/** Every route for signed-in people starts with this. */
export const API_BASE_PATH = '/api/v1'

/** The `event:` name of every live event. */
export const PLATFORM_EVENT = 'platform'

/** The first event of every connection. */
export const ReadyEventSchema = z.object({ type: z.literal('ready') })

/** Something about a project itself changed. */
export const ProjectChangedEventSchema = z.object({
  type: z.literal('project.changed'),
  projectKey: z.string().regex(PROJECT_KEY_PATTERN),
  /** What happened, for example updated. */
  action: z.string().min(1),
  /** Null when the platform did it. */
  actorId: z.uuid().nullable(),
})

/** A story, one of its tasks or one of its issue links changed. */
export const StoryChangedEventSchema = z.object({
  type: z.literal('story.changed'),
  projectKey: z.string().regex(PROJECT_KEY_PATTERN),
  storyNumber: z.int().positive(),
  /** What happened, for example updated or task.created. */
  action: z.string().min(1),
  /** Null when the platform did it. */
  actorId: z.uuid().nullable(),
})

/** A memory item was written, changed or archived. */
export const MemoryChangedEventSchema = z.object({
  type: z.literal('memory.changed'),
  projectKey: z.string().regex(PROJECT_KEY_PATTERN),
  memoryId: z.uuid(),
  /** The story of the item. Null when it belongs to none. */
  storyNumber: z.int().positive().nullable(),
  /** What happened, for example created. */
  action: z.string().min(1),
  /** Null when the platform did it. */
  actorId: z.uuid().nullable(),
})

/** A run changed: it started, was claimed, paused, ended and so on. */
export const RunChangedEventSchema = z.object({
  type: z.literal('run.changed'),
  projectKey: z.string().regex(PROJECT_KEY_PATTERN),
  runId: z.uuid(),
  /** What happened, for example started. */
  action: z.string().min(1),
  /** Null when the platform did it. */
  actorId: z.uuid().nullable(),
})

/** One step of a run changed. */
export const StepChangedEventSchema = z.object({
  type: z.literal('step.changed'),
  projectKey: z.string().regex(PROJECT_KEY_PATTERN),
  runId: z.uuid(),
  stepId: z.string().min(1),
  /** What happened, for example approved. */
  action: z.string().min(1),
  /** Null when the platform did it. */
  actorId: z.uuid().nullable(),
})

/** The repository of a project was linked or unlinked, or a sync of it or a job of its code index ended. */
export const RepoChangedEventSchema = z.object({
  type: z.literal('repo.changed'),
  projectKey: z.string().regex(PROJECT_KEY_PATTERN),
  /** What happened: linked, unlinked, synced, sync_failed, code_indexed, code_index_failed, or for CI, deployments and pull requests, delivery_changed. */
  action: z.string().min(1),
  /** Null when the platform did it. */
  actorId: z.uuid().nullable(),
})

/** A debug session of a run changed: it was opened, diagnosed, rated or closed. */
export const DebugChangedEventSchema = z.object({
  type: z.literal('debug.changed'),
  projectKey: z.string().regex(PROJECT_KEY_PATTERN),
  runId: z.uuid(),
  sessionId: z.uuid(),
  /** What happened, for example diagnosed. */
  action: z.string().min(1),
  /** Null when the platform did it. */
  actorId: z.uuid().nullable(),
})

/** A benchmark or one of its tries changed. Clients of people who may not see benchmarks find nothing behind it. */
export const BenchmarkChangedEventSchema = z.object({
  type: z.literal('benchmark.changed'),
  projectKey: z.string().regex(PROJECT_KEY_PATTERN),
  benchmarkId: z.uuid(),
  /** What happened: created, started, stopped, try_started, try_finished, try_skipped or try_repeated. */
  action: z.string().min(1),
  /** Null when the platform did it. */
  actorId: z.uuid().nullable(),
})

/**
 * Something about the environments of the caller changed: a check, or what runs on a computer. Only the person whose
 * computer it is gets this.
 */
export const EnvironmentChangedEventSchema = z.object({
  type: z.literal('environment.changed'),
  projectKey: z.string().regex(PROJECT_KEY_PATTERN),
  /** What happened: checked, starting, running, failed or stopped. */
  action: z.string().min(1),
  /** Null when the platform did it. */
  actorId: z.uuid().nullable(),
})

/** The sign-in accounts of the caller or their connection to GitHub changed. Only they get this. */
export const AccountChangedEventSchema = z.object({ type: z.literal('account.changed') })

/** Everything the stream sends. The tasks that add endpoints add their events here. */
export const PlatformEventSchema = z.discriminatedUnion('type', [
  ReadyEventSchema,
  ProjectChangedEventSchema,
  StoryChangedEventSchema,
  MemoryChangedEventSchema,
  RunChangedEventSchema,
  StepChangedEventSchema,
  RepoChangedEventSchema,
  DebugChangedEventSchema,
  BenchmarkChangedEventSchema,
  EnvironmentChangedEventSchema,
  AccountChangedEventSchema,
])
export type PlatformEvent = z.infer<typeof PlatformEventSchema>

/** An event about one project. Only people who may see the project get it. */
export type ProjectEvent = Exclude<PlatformEvent, { type: 'ready' | 'account.changed' }>
