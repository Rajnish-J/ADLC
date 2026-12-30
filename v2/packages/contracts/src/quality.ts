// How good the agents are on the work of the project: scorecards from real runs, and benchmarks. Each measure is defined
// in docs/adr/0013-quality-measures-and-policies.md.
import { z } from 'zod'
import { RepoPathSchema } from './repositories.js'
import { RunClientIdSchema, RunSchema, RunStatusSchema } from './runs.js'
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

/** How far back a scorecard can look. */
export const SCORECARD_DAYS = [7, 30, 90, 365] as const
export const SCORECARD_DAYS_DEFAULT = 90
export const SCORECARD_RUNS_PAGE = 50
/** The newest versions of the instructions of an agent that can be compared. */
export const AGENT_VERSIONS_MAX = 10

const days = z.coerce.number().pipe(z.literal(SCORECARD_DAYS)).default(SCORECARD_DAYS_DEFAULT)
const by = ScorecardGroupSchema.default('harness')

export const ScorecardQuerySchema = z.strictObject({ days, by })
export type ScorecardQuery = z.infer<typeof ScorecardQuerySchema>

/** One row of a scorecard, or all of them without `of`. An empty `of` is the row whose name is not known. */
const row = { days, by, of: z.string().max(300).optional(), measure: QualityMeasureSchema.default('finished') }
export const TrendQuerySchema = z.strictObject(row)
export type TrendQuery = z.infer<typeof TrendQuerySchema>
export const ScoredRunsQuerySchema = z.strictObject({
  ...row,
  /** Only runs with these instructions of the agent. */
  version: z.string().max(100).optional(),
  page: z.coerce.number().pipe(z.int().min(1).max(1_000)).default(1),
})
export type ScoredRunsQuery = z.infer<typeof ScoredRunsQuerySchema>

/** Runs with their numbers. A run where several agents worked counts for each of them. */
export const ScoreSchema = z.object({
  /** How many runs ended in which way. Only completed and failed ones are in the measures. */
  ended: z.object({ completed: count, failed: count, cancelled: count, expired: count }),
  /** Shares are from 0 to 1, working time is in milliseconds, and the others are numbers for one run. */
  measures: z.record(QualityMeasureSchema, MeasuredSchema),
  /** Runs that ended with fewer tests, or more skipped ones. They stand next to the tests that are green. */
  runsWithLostTests: count,
  /** How many rules found something in a run, by what they do then. */
  problems: z.object({ note: count, approval: count, block: count }),
})
export type Score = z.infer<typeof ScoreSchema>

export const ScorecardRowSchema = z.object({
  /** The id of the coding agent, the slug of the agent, the name of the workflow or of the model. Null: not known. */
  name: z.string().nullable(),
  ...ScoreSchema.shape,
})
export type ScorecardRow = z.infer<typeof ScorecardRowSchema>

export const ScorecardSchema = z.object({
  days: z.int(),
  by: ScorecardGroupSchema,
  all: ScoreSchema,
  /** The one with the most runs first. */
  rows: z.array(ScorecardRowSchema),
})
export type Scorecard = z.infer<typeof ScorecardSchema>

export const TrendSchema = z.object({
  measure: QualityMeasureSchema,
  /** The oldest first. */
  points: z.array(z.object({ from: z.iso.datetime(), to: z.iso.datetime(), measured: MeasuredSchema })),
})
export type Trend = z.infer<typeof TrendSchema>

/** A run behind a number, and what it added to it. */
export const ScoredRunSchema = z.object({
  id: z.uuid(),
  workflowName: z.string(),
  status: RunStatusSchema,
  finishedAt: z.iso.datetime(),
  /** For a share, how much of the run counted: 1 for yes and 0 for no. */
  value: z.number().nonnegative(),
})
export type ScoredRun = z.infer<typeof ScoredRunSchema>
export const ScoredRunListSchema = z.object({
  measure: QualityMeasureSchema,
  /** The newest first. */
  runs: z.array(ScoredRunSchema),
  /** On all pages. */
  total: count,
  /** Runs that say nothing about the measure, so they are not in it. */
  withoutData: count,
})
export type ScoredRunList = z.infer<typeof ScoredRunListSchema>

/** What changed when the instructions of an agent did. */
export const AgentVersionsSchema = z.object({
  agentSlug: z.string(),
  /** The newest first. */
  versions: z.array(
    z.object({
      /** Stands for the instructions. Null for runs from before it was kept. */
      version: z.string().nullable(),
      /** When the first and the last run with it ended, within the time span. */
      from: z.iso.datetime(),
      to: z.iso.datetime(),
      ...ScoreSchema.shape,
    }),
  ),
})
export type AgentVersions = z.infer<typeof AgentVersionsSchema>
export const AgentVersionsQuerySchema = z.strictObject({ days })

/** One line about a coding agent for somebody who picks one. */
export function scoreHint({ measures: { finished } }: Pick<Score, 'measures'>, lookedBack: number): string {
  if (finished.kind !== 'value') return 'Too few runs here to say how good it is.'
  return `Finished ${Math.round(finished.value * 100)}% of ${finished.runs} runs in ${lookedBack} days.`
}

// Benchmarks.

export const BENCHMARK_TRIES_DEFAULT = 3
export const BENCHMARK_TRIES_MAX = 10
export const BENCHMARK_TASKS_MAX = 20
export const BENCHMARK_SETUPS_MAX = 4

const commit = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/)

const command = z.string().trim().min(1).max(500)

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
  /** What makes a folder with only these files ready, such as installing its packages. It runs before the agent starts. */
  prepare: z.array(command).max(5).default([]),
  /** They run from the root of the repository, after the agent is done. All of them have to succeed. */
  commands: z.array(command).min(1).max(5),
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
export const BenchmarkTaskListSchema = z.object({
  /** The newest first. Those that are not offered any more are at the end. */
  tasks: z.array(BenchmarkTaskSchema),
})
export type BenchmarkTaskList = z.infer<typeof BenchmarkTaskListSchema>

/** What the check of a task found. One where either is not so says nothing about an agent, and is not saved. */
export const BenchmarkTaskCheckSchema = z.strictObject({
  startFailed: z.literal(true),
  solutionPassed: z.literal(true),
})
export const AddBenchmarkTaskInputSchema = z.strictObject({
  ...BenchmarkTaskContentSchema.shape,
  check: BenchmarkTaskCheckSchema,
})
export type AddBenchmarkTaskInput = z.infer<typeof AddBenchmarkTaskInputSchema>
/** Its new content, with the version that was changed. */
export const UpdateBenchmarkTaskInputSchema = z.strictObject({
  ...AddBenchmarkTaskInputSchema.shape,
  version: z.int().positive(),
})
export type UpdateBenchmarkTaskInput = z.infer<typeof UpdateBenchmarkTaskInputSchema>
export const ArchiveBenchmarkTaskInputSchema = z.strictObject({ archived: z.boolean() })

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
  /** How long the agents worked on their steps. The time until a person sent the first message is not in it. */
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

const label = z.string().trim().min(1).max(100)

export const CreateBenchmarkInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  taskIds: z
    .array(z.uuid())
    .min(1)
    .max(BENCHMARK_TASKS_MAX)
    .refine((ids) => new Set(ids).size === ids.length, 'Name each task once.'),
  setups: z
    .array(
      z.strictObject({
        label,
        harness: HarnessIdSchema,
        workflowId: z.uuid(),
        model: z.string().trim().min(1).max(200).optional(),
      }),
    )
    .min(1)
    .max(BENCHMARK_SETUPS_MAX)
    .refine((all) => new Set(all.map((setup) => setup.label.toLowerCase())).size === all.length, {
      message: 'Give each setup a name of its own.',
    }),
  tries: z.int().min(1).max(BENCHMARK_TRIES_MAX).default(BENCHMARK_TRIES_DEFAULT),
  withJudge: z.boolean().default(false),
})
export type CreateBenchmarkInput = z.input<typeof CreateBenchmarkInputSchema>

/** How many runs a benchmark needs. The person confirms this number. */
export const benchmarkRuns = (tasks: number, setups: number, tries: number) => tasks * setups * tries

/** Below this many tries of a task with a setup, nothing is concluded. */
export const BENCHMARK_TRIES_MIN = 3
/** A difference that chance alone makes less often than this is taken for one. */
export const BENCHMARK_CHANCE_MAX = 0.05

/**
 * How often chance alone makes the largest difference there can be: one setup solves everything, and the other nothing. When
 * that is not below BENCHMARK_CHANCE_MAX, no result of such a benchmark can say which of two setups is better.
 */
export function bestChance(tasks: number, tries: number): number {
  let ways = 1
  for (let at = 1; at <= tries; at++) ways = (ways * (tries + at)) / at
  return Math.min(1, 2 * ways ** -tasks)
}

const milliseconds = count.nullable()
const cell = {
  solved: count,
  /** The tries that say something: solved, not solved, and stopped by a rule. */
  counted: count,
  /** Those among them that a rule stopped. */
  stoppedByRule: count,
  broken: count,
  skipped: count,
  /** Those that are not over. */
  open: count,
  /** The median, the shortest and the longest time that the agents worked. Null when it is not known. */
  medianMs: milliseconds,
  shortestMs: milliseconds,
  longestMs: milliseconds,
}

/** Two setups on the same tasks. */
export const BenchmarkComparisonSchema = z.object({
  setupIds: z.tuple([z.uuid(), z.uuid()]),
  /**
   * `different`: chance alone hardly makes such a difference. `unclear`: it could be chance. That does not mean that they
   * are as good as each other. `too_few`: a task has fewer than BENCHMARK_TRIES_MIN tries that count.
   */
  kind: z.enum(['different', 'unclear', 'too_few']),
  /** The setup that solved more. Null without a conclusion. */
  better: z.uuid().nullable(),
  /**
   * How often chance alone makes a difference at least this large, by an exact test that compares each task with itself.
   * It is raised when more than two setups are compared. Null for `too_few`.
   */
  chance: z.number().min(0).max(1).nullable(),
})
export type BenchmarkComparison = z.infer<typeof BenchmarkComparisonSchema>

export const BenchmarkResultsSchema = z.object({
  /** One for each task and setup. */
  cells: z.array(z.object({ taskId: z.uuid(), setupId: z.uuid(), ...cell })),
  setups: z.array(
    z.object({
      setupId: z.uuid(),
      ...cell,
      /** The share of tries that solved it, for the task where that went worst and the one where it went best. */
      worstTask: z.number().min(0).max(1).nullable(),
      bestTask: z.number().min(0).max(1).nullable(),
    }),
  ),
  /** Each pair of setups. */
  comparisons: z.array(BenchmarkComparisonSchema),
})
export type BenchmarkResults = z.infer<typeof BenchmarkResultsSchema>

/** What is not the same any more as when the benchmark was made. Another benchmark would not compare with it. */
export const BenchmarkChangeSchema = z.object({
  kind: z.enum(['task_changed', 'task_archived', 'workflow_changed', 'workflow_deleted', 'agents_changed']),
  /** Of the task or of the setup. */
  id: z.uuid(),
  name: z.string(),
})
export type BenchmarkChange = z.infer<typeof BenchmarkChangeSchema>

export const BenchmarkDetailSchema = z.object({
  benchmark: BenchmarkSchema,
  setups: z.array(BenchmarkSetupSchema),
  /** In the order in which they run. */
  tries: z.array(BenchmarkTrySchema),
  results: BenchmarkResultsSchema,
  changes: z.array(BenchmarkChangeSchema),
})
export type BenchmarkDetail = z.infer<typeof BenchmarkDetailSchema>

export const BenchmarkListSchema = z.object({
  /** The newest first. */
  benchmarks: z.array(
    z.object({
      ...BenchmarkSchema.omit({ tasks: true }).shape,
      taskCount: count,
      setups: z.array(z.string()),
      /** How many tries it has, and how many of them are over. */
      tryCount: count,
      doneCount: count,
    }),
  ),
})
export type BenchmarkList = z.infer<typeof BenchmarkListSchema>

export const StartBenchmarkTryInputSchema = z.strictObject({ clientId: RunClientIdSchema })
/** A try whose run waits for the window that asked for it. */
export const StartedBenchmarkTrySchema = z.object({ try: BenchmarkTrySchema, run: RunSchema })
export type StartedBenchmarkTry = z.infer<typeof StartedBenchmarkTrySchema>

export const BENCHMARK_PATCH_MAX = 60_000
export const FinishBenchmarkTryInputSchema = z.strictObject({
  /**
   * What the commands of the task said about the work, or `broken` when that could not be found out. Left out when the
   * run did not come to its end, because then the platform knows how the try went.
   */
  checks: z
    .strictObject({ outcome: z.enum(['passed', 'failed', 'broken']), reason: z.string().max(2_000).nullable() })
    .optional(),
  /** What the run changed, without secrets, for the AI judge. It is not kept. */
  patch: z.string().max(BENCHMARK_PATCH_MAX).optional(),
})
export type FinishBenchmarkTryInput = z.infer<typeof FinishBenchmarkTryInputSchema>
