// How good the agents are on the work of the project: scorecards from real runs, and benchmarks. Each measure is defined
// in docs/adr/0013-quality-measures-and-policies.md.
import { z } from 'zod'
import { RepoPathSchema } from './repositories.js'
import { HarnessIdSchema } from './workflowSpec.js'

const count = z.int().nonnegative()

export const QUALITY_MEASURES = [
  'finished',
  'first_try',
  'gates_passed',
  'tests_green',
  'rework',
  'working_time',
  'tool_calls',
  'tokens',
  'policy_problems',
] as const
export const QualityMeasureSchema = z.enum(QUALITY_MEASURES)
export type QualityMeasure = z.infer<typeof QualityMeasureSchema>

/** Below this many runs with data there is no number. */
export const SCORECARD_RUNS_MIN = 10

/**
 * A measure of some runs. Too few runs and missing data are kinds of their own, so that nobody can take them for a zero.
 * `runs` is how many runs had data for it.
 */
export const MeasuredSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('value'), value: z.number().nonnegative(), runs: count }),
  z.object({ kind: z.literal('too_few'), runs: count }),
  z.object({ kind: z.literal('not_reported') }),
])
export type Measured = z.infer<typeof MeasuredSchema>

/** What the rows of a scorecard are. There is no way to ask for people. */
export const SCORECARD_GROUPS = ['harness', 'agent', 'workflow', 'model'] as const
export const ScorecardGroupSchema = z.enum(SCORECARD_GROUPS)
export type ScorecardGroup = z.infer<typeof ScorecardGroupSchema>

// Benchmarks.

export const BENCHMARK_TRIES_DEFAULT = 3
export const BENCHMARK_TRIES_MAX = 10
export const BENCHMARK_TASKS_MAX = 20
export const BENCHMARK_SETUPS_MAX = 4

const commit = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/)

/** What a task is made of. Changing any of it makes a new version. */
export const BenchmarkTaskContentSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  /** What the agent gets to work on. */
  text: z.string().trim().min(1).max(20_000),
  /** Each try starts from the files of this commit. */
  startCommit: commit,
  /** A commit that solves it. Its tests decide, and the agent cannot see it. */
  solutionCommit: commit,
  /** The files of the solution that hold its tests. They are put in after the agent is done. */
  testFiles: z.array(RepoPathSchema).max(50),
  /** All of them have to succeed. */
  commands: z.array(z.string().trim().min(1).max(500)).min(1).max(5),
})
export type BenchmarkTaskContent = z.infer<typeof BenchmarkTaskContentSchema>

export const BenchmarkTaskSchema = z.object({
  id: z.uuid(),
  ...BenchmarkTaskContentSchema.shape,
  version: z.int().positive(),
  /** When its tests failed at the start and passed with the solution. */
  checkedAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** Set when it is not offered any more. */
  archivedAt: z.iso.datetime().nullable(),
})
export type BenchmarkTask = z.infer<typeof BenchmarkTaskSchema>

/** What is compared. */
export const BenchmarkSetupSchema = z.object({
  id: z.uuid(),
  label: z.string(),
  harness: HarnessIdSchema,
  /** Null once the workflow is deleted. */
  workflowId: z.uuid().nullable(),
  workflowName: z.string(),
  workflowVersion: z.int().positive(),
  /** Stands for the instructions of the agents of the workflow, as they were when the benchmark was made. */
  agentsHash: z.string(),
  /** What the person says that the agent runs on. Null when it is not known. */
  model: z.string().nullable(),
})
export type BenchmarkSetup = z.infer<typeof BenchmarkSetupSchema>

export const BENCHMARK_STATUSES = ['waiting', 'running', 'stopped', 'finished'] as const
export const BenchmarkStatusSchema = z.enum(BENCHMARK_STATUSES)
export type BenchmarkStatus = z.infer<typeof BenchmarkStatusSchema>

/**
 * `unsolved`: the checks failed. `stopped_by_rule`: a rule ended the run, which counts as unsolved. `broken`: the try
 * itself went wrong, for example because VS Code was closed for too long. It says nothing about the setup.
 */
export const BENCHMARK_TRY_STATUSES = [
  'waiting',
  'running',
  'solved',
  'unsolved',
  'stopped_by_rule',
  'broken',
  'skipped',
] as const
export const BenchmarkTryStatusSchema = z.enum(BENCHMARK_TRY_STATUSES)
export type BenchmarkTryStatus = z.infer<typeof BenchmarkTryStatusSchema>

export const BenchmarkTrySchema = z.object({
  id: z.uuid(),
  taskId: z.uuid(),
  setupId: z.uuid(),
  /** 1 for the first try of the task with the setup. */
  number: z.int().positive(),
  status: BenchmarkTryStatusSchema,
  /** Null before it starts, and once the run is deleted. */
  runId: z.uuid().nullable(),
  /** Why it is broken, or which check failed. */
  reason: z.string().nullable(),
  /** What the AI judge said. It never decides. Null when nobody asked it, or it could not answer. */
  judge: z.object({ pass: z.boolean(), reason: z.string() }).nullable(),
  /** The time from start to end without waiting for people. */
  workingMs: count.nullable(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
})
export type BenchmarkTry = z.infer<typeof BenchmarkTrySchema>

export const BenchmarkSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  status: BenchmarkStatusSchema,
  /** How often each task is tried with each setup. */
  tries: z.int().min(1).max(BENCHMARK_TRIES_MAX),
  withJudge: z.boolean(),
  /** The tasks as they were when it was made. */
  tasks: z.array(z.object({ id: z.uuid(), version: z.int().positive(), ...BenchmarkTaskContentSchema.shape })),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
})
export type Benchmark = z.infer<typeof BenchmarkSchema>
