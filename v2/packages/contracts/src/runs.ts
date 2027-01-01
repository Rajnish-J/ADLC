// Runs: one execution of a workflow, with its steps, assignments, verdicts, changes and feedback.
import { z } from 'zod'
import { ContextBudgetSchema, ContextPurposeSchema, StepContextSchema } from './codeContext.js'
import { EnvironmentCheckSchema, ThisComputerSchema } from './environments.js'
import { LayeredRuleSchema, PolicyResultSchema, RunChecksSchema, StepGuidelinesSchema } from './policies.js'
import { BranchNameSchema, RepoPathSchema } from './repositories.js'
import { RunEventSchema } from './runEvents.js'
import { HarnessIdSchema, NodeKindSchema, SlugSchema, WorkflowSpecSchema } from './workflowSpec.js'

/**
 * `requested`: started on the web, waiting for VS Code to pick it up. `expired`: no VS Code window did so in time.
 */
export const RUN_STATUSES = [
  'requested',
  'queued',
  'running',
  'awaiting_approval',
  'completed',
  'failed',
  'cancelled',
  'expired',
] as const
export const RunStatusSchema = z.enum(RUN_STATUSES)
export type RunStatus = z.infer<typeof RunStatusSchema>

/** Where a run was started. */
export const RUN_ORIGINS = ['extension', 'server', 'web'] as const
export const RunOriginSchema = z.enum(RUN_ORIGINS)
export type RunOrigin = z.infer<typeof RunOriginSchema>

/** Who moves a run from step to step. */
export const RUN_DRIVERS = ['extension', 'orchestrator'] as const
export const RunDriverSchema = z.enum(RUN_DRIVERS)
export type RunDriver = z.infer<typeof RunDriverSchema>

/** `benchmark`: a try of a benchmark. It counts in no scorecard and is in no list of work. */
export const RUN_PURPOSES = ['work', 'benchmark'] as const
export const RunPurposeSchema = z.enum(RUN_PURPOSES)
export type RunPurpose = z.infer<typeof RunPurposeSchema>

export const RUN_STEP_STATUSES = ['running', 'succeeded', 'failed', 'skipped', 'blocked'] as const
export const RunStepStatusSchema = z.enum(RUN_STEP_STATUSES)
export type RunStepStatus = z.infer<typeof RunStepStatusSchema>

/** An agent step first plans, then executes the approved plan. */
export const STEP_PHASES = ['plan', 'execute'] as const
export const StepPhaseSchema = z.enum(STEP_PHASES)
export type StepPhase = z.infer<typeof StepPhaseSchema>

export const STEP_ASSIGNMENT_STATUSES = ['pending', 'delivered', 'submitted', 'cancelled'] as const
export const StepAssignmentStatusSchema = z.enum(STEP_ASSIGNMENT_STATUSES)
export type StepAssignmentStatus = z.infer<typeof StepAssignmentStatusSchema>

const tokens = z.int().nonnegative()

export const PENDING_KINDS = ['plan', 'approval', 'policy'] as const
export const PendingKindSchema = z.enum(PENDING_KINDS)
/** The step id of what is asked about the whole run, once its steps are done. */
export const RUN_END_STEP_ID = 'run-end'

/** What a paused run waits for. */
export const PendingApprovalSchema = z.object({
  stepId: z.string(),
  /** An agent's plan, an approval step of the workflow, or a rule that something needs approval for. */
  kind: PendingKindSchema,
  question: z.string(),
  /** What is being approved, for example the text of the plan, or the rules and the files. */
  context: z.string().nullable(),
  /**
   * Who may answer about a rule. `starter`: only rules of the person who started the run ask, so they may answer too.
   * `lead`, and left out: a lead, an owner or an org admin.
   */
  answeredBy: z.enum(['lead', 'starter']).optional(),
})
export type PendingApproval = z.infer<typeof PendingApprovalSchema>

export const RunSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  /** The story it works on. Null for a run without a story, or once the story is deleted. */
  storyId: z.uuid().nullable(),
  /** The task of that story it works on, if any. */
  taskId: z.uuid().nullable(),
  /** Null once the workflow is deleted. */
  workflowId: z.uuid().nullable(),
  workflowVersion: z.int().positive().nullable(),
  workflowName: z.string(),
  /** The workflow as it was when the run started. Later edits do not affect the run. */
  specSnapshot: WorkflowSpecSchema,
  driver: RunDriverSchema,
  origin: RunOriginSchema,
  purpose: RunPurposeSchema.default('work'),
  status: RunStatusSchema,
  /** Who started it. Null once the user is deleted. */
  userId: z.uuid().nullable(),
  /** The harness for steps that do not name one. */
  harness: HarnessIdSchema.nullable(),
  model: z.string().nullable(),
  /** The VS Code window that picked the run up. */
  clientId: z.string().nullable(),
  /** The task in the user's own words. */
  prompt: z.string().nullable(),
  pendingApproval: PendingApprovalSchema.nullable(),
  error: z.string().nullable(),
  tokensIn: tokens,
  tokensOut: tokens,
  createdAt: z.iso.datetime(),
  claimedAt: z.iso.datetime().nullable(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
  /** The run it tries again from. Null for any other run, and once that run is deleted. */
  parentRunId: z.uuid().nullable().default(null),
  /** The step of that run it starts at. The steps before it are taken over. Null for any other run. */
  fromStepId: z.string().nullable().default(null),
  /** What the person wants to be different this time. */
  retryInstruction: z.string().nullable().default(null),
  /** It waits at its start until the environment of the project is ready. */
  environmentCheck: z.boolean().default(false),
})
export type Run = z.infer<typeof RunSchema>

export const ApprovalDecisionSchema = z.object({
  approved: z.boolean(),
  comment: z.string().nullable(),
  /** The id of the user who decided. */
  decidedBy: z.uuid().nullable(),
})
export type ApprovalDecision = z.infer<typeof ApprovalDecisionSchema>

/** A skill a step used: seen in the harness's activity (`observed`) or reported by the agent (`declared`). */
export const SkillUseSchema = z.object({ slug: SlugSchema, evidence: z.enum(['observed', 'declared']) })
export type SkillUse = z.infer<typeof SkillUseSchema>

export const RunStepSchema = z.object({
  runId: z.uuid(),
  /** Unique within the run. A node that runs twice has two steps. */
  stepId: z.string(),
  /** The order of the steps in the run. */
  seq: z.int().nonnegative(),
  nodeId: z.string(),
  kind: NodeKindSchema,
  label: z.string(),
  status: RunStepStatusSchema,
  agentSlug: SlugSchema.nullable(),
  /** The skills the step was given. */
  skills: z.array(SlugSchema),
  skillsUsed: z.array(SkillUseSchema),
  harness: HarnessIdSchema.nullable(),
  model: z.string().nullable(),
  plan: z.string().nullable(),
  output: z.string().nullable(),
  error: z.string().nullable(),
  /** The decision on an approval step or on the step's plan. */
  approval: ApprovalDecisionSchema.nullable(),
  /** The verdict of a gate step. Its scores are in the run's evaluations. */
  gatePass: z.boolean().nullable(),
  gateReason: z.string().nullable(),
  changedFiles: z.array(z.string()),
  toolCalls: z.int().nonnegative().nullable(),
  tokensIn: tokens.nullable(),
  tokensOut: tokens.nullable(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  /** The run that did this step. Null when this run did it itself. */
  takenFromRunId: z.uuid().nullable().default(null),
})
export type RunStep = z.infer<typeof RunStepSchema>

/** One phase of an agent step, handed to a harness. */
export const StepAssignmentSchema = z.object({
  id: z.uuid(),
  runId: z.uuid(),
  stepId: z.string(),
  nodeId: z.string(),
  phase: StepPhaseSchema,
  harness: HarnessIdSchema,
  status: StepAssignmentStatusSchema,
  /** What the harness receives, as in HarnessAssignmentSchema. */
  payload: z.record(z.string(), z.unknown()),
  /** What the harness sent back. */
  result: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.iso.datetime(),
  deliveredAt: z.iso.datetime().nullable(),
  submittedAt: z.iso.datetime().nullable(),
})
export type StepAssignment = z.infer<typeof StepAssignmentSchema>

/** One evaluator's verdict on a gate step. */
export const RunEvaluationSchema = z.object({
  runId: z.uuid(),
  stepId: z.string(),
  evaluator: z.string(),
  /** Null when the evaluator gives only pass or fail. */
  score: z.number().nullable(),
  threshold: z.number().nullable(),
  pass: z.boolean(),
  /** False for an advisory evaluator, whose failure does not block the run. */
  required: z.boolean(),
  reason: z.string().nullable(),
  tokensIn: tokens.nullable(),
  tokensOut: tokens.nullable(),
  /**
   * More about it. For `tests_pass`: `checked`, false when there was nothing to go by, and `sessionId`, the debug session
   * about the failure or null.
   */
  details: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.iso.datetime(),
})
export type RunEvaluation = z.infer<typeof RunEvaluationSchema>

export const FILE_CHANGE_STATUSES = [
  'added',
  'modified',
  'deleted',
  'renamed',
  'copied',
  'untracked',
  'type_changed',
  'unknown',
] as const
export const FileChangeStatusSchema = z.enum(FILE_CHANGE_STATUSES)
export type FileChangeStatus = z.infer<typeof FileChangeStatusSchema>

export const ChangedFileSchema = z.object({
  path: z.string().min(1),
  /** The earlier path of a renamed or copied file. */
  oldPath: z.string().nullable(),
  status: FileChangeStatusSchema,
  additions: z.int().nonnegative(),
  deletions: z.int().nonnegative(),
  binary: z.boolean(),
  /** True when the file may hold secrets. Its content is then never in the patch. */
  excluded: z.boolean(),
})
export type ChangedFile = z.infer<typeof ChangedFileSchema>

export const RunCommitSchema = z.object({
  sha: z.string().regex(/^[0-9a-f]{7,64}$/),
  message: z.string(),
  committedAt: z.iso.datetime().nullable(),
})
export type RunCommit = z.infer<typeof RunCommitSchema>

/** Everything that changed in the folder of a run since it began there, whoever changed it. */
export const RunChangesSchema = z.object({
  runId: z.uuid(),
  branch: z.string().nullable(),
  baseSha: z.string().nullable(),
  headSha: z.string().nullable(),
  files: z.array(ChangedFileSchema),
  /** True when more files changed than are listed. */
  filesTruncated: z.boolean(),
  additions: z.int().nonnegative(),
  deletions: z.int().nonnegative(),
  commits: z.array(RunCommitSchema),
  /** Null without extended capture, after its end date, and for a person who may not read output. */
  patch: z.string().nullable(),
  /** True when the patch was too large and was cut. */
  patchTruncated: z.boolean(),
  /** When the patch is or was deleted. Null when there never was one. */
  patchExpiresAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
})
export type RunChanges = z.infer<typeof RunChangesSchema>

/** Thumbs up (1) or down (-1). */
export const RunRatingSchema = z.union([z.literal(1), z.literal(-1)])
export type RunRating = z.infer<typeof RunRatingSchema>

/** One person's opinion of a run. */
export const RunFeedbackSchema = z.object({
  runId: z.uuid(),
  userId: z.uuid(),
  rating: RunRatingSchema,
  comment: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type RunFeedback = z.infer<typeof RunFeedbackSchema>

export const FEEDBACK_COMMENT_MAX = 2_000

/** The body of PUT /projects/:key/runs/:id/feedback. It replaces what the person said before. */
export const RateRunInputSchema = z.strictObject({
  rating: RunRatingSchema,
  comment: z.string().trim().min(1).max(FEEDBACK_COMMENT_MAX).nullable().default(null),
})
export type RateRunInput = z.input<typeof RateRunInputSchema>

/** What people think of a run. It names nobody, because it is about the agent. */
export const RunOpinionsSchema = z.object({
  up: z.int().nonnegative(),
  down: z.int().nonnegative(),
  /** What others wrote, newest first. */
  comments: z.array(z.object({ rating: RunRatingSchema, comment: z.string() })),
  /** What the person who asks said. */
  mine: z.object({ rating: RunRatingSchema, comment: z.string().nullable() }).nullable(),
})
export type RunOpinions = z.infer<typeof RunOpinionsSchema>

// The gateway's run endpoints (/api/v1/projects/:key/runs).

/** The VS Code extension of the platform: its publisher and its name. */
export const EXTENSION_ID = 'adlc.adlc-extension'

/** Opens a run that waits for VS Code there. The extension asks the person before it starts anything. */
export function runLinkFor(projectKey: string, runId: string): string {
  return `vscode://${EXTENSION_ID}/run?project=${encodeURIComponent(projectKey)}&run=${encodeURIComponent(runId)}`
}

/** Runs the tests again for a run that goes on in a window of VS Code. The extension asks the person first. */
export function testsLinkFor(projectKey: string, runId: string, name?: string): string {
  const query = [`project=${encodeURIComponent(projectKey)}`, `run=${encodeURIComponent(runId)}`]
  if (name) query.push(`name=${encodeURIComponent(name)}`)
  return `vscode://${EXTENSION_ID}/tests?${query.join('&')}`
}

/** Runs a benchmark, or goes on with it. The extension shows first what will run, and asks the person. */
export function benchmarkLinkFor(projectKey: string, id: string): string {
  return `vscode://${EXTENSION_ID}/benchmark?project=${encodeURIComponent(projectKey)}&id=${encodeURIComponent(id)}`
}

/** Checks the environment of the open folder for a project. With an id, it stops that one after a question. */
export function environmentLinkFor(projectKey: string, stopId?: string): string {
  const query = [`project=${encodeURIComponent(projectKey)}`]
  if (stopId) query.push(`stop=${encodeURIComponent(stopId)}`)
  return `vscode://${EXTENSION_ID}/environment?${query.join('&')}`
}

/** The VS Code window a run is for. */
export const RunClientIdSchema = z.string().regex(/^[\w-]{8,64}$/)

/** The body of POST /projects/:key/runs. A run works on a story, or is a quick fix that only has a prompt. */
export const StartRunInputSchema = z
  .strictObject({
    workflowId: z.uuid(),
    harness: HarnessIdSchema,
    storyNumber: z.int().positive().optional(),
    /** A task of that story. */
    taskNumber: z.int().positive().optional(),
    /** The quick fix to make, or extra instructions for the story. */
    prompt: z.string().trim().min(1).max(4_000).optional(),
    model: z.string().min(1).max(120).optional(),
    /** The VS Code window to send the run to. */
    clientId: RunClientIdSchema.optional(),
  })
  .refine((input) => input.storyNumber !== undefined || input.prompt !== undefined, {
    path: ['prompt'],
    message: 'Pick a story or describe the fix.',
  })
  .refine((input) => input.taskNumber === undefined || input.storyNumber !== undefined, {
    path: ['storyNumber'],
    message: 'A task needs its story.',
  })
export type StartRunInput = z.infer<typeof StartRunInputSchema>

/** The body of POST /projects/:key/runs/:id/claim. */
export const ClaimRunInputSchema = z.strictObject({
  clientId: RunClientIdSchema,
  /** The folder has the files of the step that the run starts at. A run that tries again is given to no other window. */
  restored: z.literal(true).optional(),
})
export type ClaimRunInput = z.infer<typeof ClaimRunInputSchema>

/** The body of POST /projects/:key/runs/:id/cancel. It may be left out. */
export const CancelRunInputSchema = z.strictObject({ reason: z.string().trim().min(1).max(2_000).optional() })
export type CancelRunInput = z.infer<typeof CancelRunInputSchema>

/** The body of POST /projects/:key/runs/:id/approval. */
export const ApproveRunInputSchema = z.strictObject({
  /** The paused step being decided, so that a later pause is never approved by mistake. */
  stepId: z.string().min(1).max(200),
  /** What is being decided: one step can wait for its plan first and for a rule later. */
  kind: PendingKindSchema.optional(),
  approved: z.boolean(),
  comment: z.string().trim().min(1).max(2_000).optional(),
})
export type ApproveRunInput = z.infer<typeof ApproveRunInputSchema>

// The harness protocol: a VS Code window says which harnesses it has, takes the steps of its runs and hands in their
// results.

/**
 * What a window needs so that the rules can be checked. `checks`: the extension knows how. `git`: the open folder is in a
 * git repository, which says what changed. No run starts without them. `environment`: the extension can check the
 * environment of the project. Only a run that waits for that check needs it.
 */
export const WINDOW_FEATURES = ['checks', 'git', 'environment'] as const
export type WindowFeature = (typeof WINDOW_FEATURES)[number]

/** The body of PUT /harness-windows/:clientId, sent every 15 seconds. */
export const HarnessWindowInputSchema = z.strictObject({
  harnesses: z.array(HarnessIdSchema).min(1).max(20),
  /** Left out by an older version of the extension. */
  features: z.array(SlugSchema).max(20).optional(),
  /** The computer of the window, so that its person sees that it is there. Left out by an older version too. */
  computer: ThisComputerSchema.optional(),
})
export type HarnessWindowInput = z.infer<typeof HarnessWindowInputSchema>

/** The `details` of the 409 `missing_harnesses` that a start or a claim can answer. */
export const MissingHarnessesSchema = z.object({ missing: z.array(HarnessIdSchema).min(1) })
export type MissingHarnesses = z.infer<typeof MissingHarnessesSchema>

/** The body of POST /projects/:key/runs/:id/next: the harness that asks, in the window that claimed the run. */
export const NextAssignmentInputSchema = z.strictObject({ clientId: RunClientIdSchema, harness: HarnessIdSchema })
export type NextAssignmentInput = z.infer<typeof NextAssignmentInputSchema>

/**
 * The groups of platform tools a coding agent can get. `run` is what it needs to work on a run at all, so every step has
 * it. `debug` runs the tests of the project and explains failures. A step gets it when the project says how it is tested.
 * `context` finds code. A step gets it with its context package. `recordings` tells what was tried before. A step gets it
 * when there is something to tell. `environment` checks what the project needs and starts its services. The extension adds
 * it when the repository describes that.
 */
export const TOOL_GROUPS = ['run', 'memory', 'debug', 'context', 'recordings', 'environment'] as const
export type ToolGroup = (typeof TOOL_GROUPS)[number]

/** The groups of a step that names none. */
export const DEFAULT_TOOL_GROUPS: readonly ToolGroup[] = ['run', 'memory']

/** One phase of a step, as a harness gets it. */
export const HarnessAssignmentSchema = z.object({
  id: z.uuid(),
  stepId: z.string(),
  nodeId: z.string(),
  phase: StepPhaseSchema,
  harness: HarnessIdSchema,
  agentSlug: z.string(),
  skills: z.array(z.string()),
  /** The prompt of the step. Without one, the output of the agent step before this one, or the task of the run. */
  task: z.string(),
  /** The only tools of the agent that it may use in this step. Left out for all of them. */
  tools: z.array(z.string()).optional(),
  /** The model that the workflow wants. It comes before that of the agent. */
  model: z.string().optional(),
  /** How often the agent may ask the model. */
  maxTurns: z.int().positive().optional(),
  /** The run goes on after an error. The rules look at what changed, so an error needs `checks` too. */
  goesOn: z.literal(true).optional(),
  /** The plan that was approved. Null for a plan, and for a step that needs no approval. */
  approvedPlan: z.string().nullable(),
  /**
   * Set when a gate sent the run back because of the tests: why, and the diagnosis. It quotes evidence, so it is written
   * when the step is given out and not kept with it.
   */
  findings: z.string().optional(),
  /**
   * The groups of tools the step needs, as in TOOL_GROUPS. Left out, it gets the default ones. A client ignores a name it
   * does not know, so that an older extension can still do the step.
   */
  toolGroups: z.array(z.string().min(1).max(40)).max(20).optional(),
  /**
   * There is a context package for this step. The window asks for it with POST /projects/:key/runs/:id/context. Left out
   * when the step, or the project, does not want one, or when no repository is linked.
   */
  context: z.object({ purpose: ContextPurposeSchema, budget: ContextBudgetSchema.nullable() }).optional(),
  /** How the project and the person want the work to be done. Nothing checks it. */
  guidelines: StepGuidelinesSchema.optional(),
  /** The rules that hold now, without the one about secrets. The platform checks them when the step is handed in. */
  rules: z.array(LayeredRuleSchema).optional(),
})
export type HarnessAssignment = z.infer<typeof HarnessAssignmentSchema>

/**
 * What a harness does next. `handoff`: the next step belongs to another harness, so this one ends its turn. `wait`:
 * there is no step now, so ask again later. `done`: the run is over.
 */
export const NextAssignmentSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('assignment'), assignment: HarnessAssignmentSchema }),
  z.object({ status: z.literal('handoff'), harness: HarnessIdSchema }),
  z.object({
    status: z.literal('wait'),
    runStatus: RunStatusSchema,
    /** The run waits for a check of the environment that passes. The window that has it makes the check. */
    waitsFor: z.literal('environment').optional(),
  }),
  z.object({ status: z.literal('done'), runStatus: RunStatusSchema }),
])
export type NextAssignment = z.infer<typeof NextAssignmentSchema>

/** The body of POST /projects/:key/runs/:id/context, from the window that has the run. */
export const StepContextInputSchema = z.strictObject({
  clientId: RunClientIdSchema,
  assignmentId: z.uuid(),
  /** The branch in the folder of the developer. */
  branch: BranchNameSchema.optional(),
  /** What the run changed so far, for a review. */
  changed: z.array(RepoPathSchema).max(500).optional(),
})
export type StepContextInput = z.infer<typeof StepContextInputSchema>

const count = z.int().nonnegative().max(2_147_483_647)

/**
 * The body of POST /projects/:key/runs/:id/assignments/:assignmentId/submit. A plan takes `plan`, an execution takes
 * `output`, and either takes `error` when the harness could not do it.
 */
export const SubmitAssignmentInputSchema = z
  .strictObject({
    clientId: RunClientIdSchema,
    plan: z.string().max(200_000).optional(),
    output: z.string().max(200_000).optional(),
    model: z.string().min(1).max(120).optional(),
    skillsUsed: z.array(SkillUseSchema).max(100).optional(),
    changedFiles: z.array(z.string().max(1_000)).max(2_000).optional(),
    /** Stands for every file as it is after the step, as in a test run. A gate compares the two. */
    treeHash: z
      .string()
      .regex(/^[0-9a-f]{40,64}$/)
      .optional(),
    toolCalls: count.optional(),
    tokensIn: count.optional(),
    tokensOut: count.optional(),
    /** What changed since the run began. Without it the rules count as not checked, and the run stops. */
    checks: RunChecksSchema.optional(),
    error: z.string().min(1).max(2_000).optional(),
  })
  .refine((input) => [input.plan, input.output, input.error].some((value) => value !== undefined), {
    path: ['output'],
    message: 'Send a plan, an output or an error.',
  })
export type SubmitAssignmentInput = z.infer<typeof SubmitAssignmentInputSchema>

export const RUN_PAGE_SIZE = 50
export const RUN_PAGE_SIZE_MAX = 100

/** The query of GET /projects/:key/runs. */
export const RunListQuerySchema = z.strictObject({
  status: RunStatusSchema.optional(),
  storyNumber: z.coerce.number().int().positive().max(999_999_999).optional(),
  limit: z.coerce.number().int().min(1).max(RUN_PAGE_SIZE_MAX).default(RUN_PAGE_SIZE),
  /** The `nextCursor` of the page before this one. */
  before: z.uuid().optional(),
})
export type RunListQuery = z.infer<typeof RunListQuerySchema>

/** The answer of GET /projects/:key/runs. */
export const RunListSchema = z.object({
  /** Newest first. */
  runs: z.array(RunSchema),
  /** Send it as `before` to get older runs. Null on the last page. */
  nextCursor: z.uuid().nullable(),
})
export type RunList = z.infer<typeof RunListSchema>

export const MY_RUNS_DEFAULT_LIMIT = 10

/** The query of GET /me/runs. */
export const MyRunListQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(RUN_PAGE_SIZE_MAX).default(MY_RUNS_DEFAULT_LIMIT),
})
export type MyRunListQuery = z.infer<typeof MyRunListQuerySchema>

/** The answer of GET /me/runs. */
export const MyRunListSchema = z.object({
  /** Newest first, whoever started them, from every active project the caller may see. */
  runs: z.array(
    z.object({
      run: RunSchema,
      projectKey: z.string(),
      /** The story the run works on. Null for a run without a story, or once the story is deleted. */
      story: z.object({ key: z.string(), title: z.string() }).nullable(),
    }),
  ),
})
export type MyRunList = z.infer<typeof MyRunListSchema>

/** The most events a run's detail holds. */
export const RUN_DETAIL_EVENTS_MAX = 1_000

/** The answer of GET /projects/:key/runs/:id. */
export const RunDetailSchema = z.object({
  run: RunSchema,
  steps: z.array(RunStepSchema),
  /** In order. Only the latest ones when there are more than 1000. */
  events: z.array(RunEventSchema),
  eventsTruncated: z.boolean(),
  evaluations: z.array(RunEvaluationSchema),
  /** Null until the run reports what it changed. */
  changes: RunChangesSchema.nullable(),
  /** The context packages of its steps, as far as they were recorded. */
  contexts: z.array(StepContextSchema).default([]),
  /** What each rule said about each step, in order. Empty for a run from before there were rules. */
  policyResults: z.array(PolicyResultSchema).default([]),
  feedback: RunOpinionsSchema.default({ up: 0, down: 0, comments: [], mine: null }),
  /**
   * Set while the run waits for its environment. `check` is the latest one, and null before the first and for everyone but
   * the person whose computer it is about.
   */
  environmentWait: z.object({ check: EnvironmentCheckSchema.nullable() }).nullable().default(null),
})
export type RunDetail = z.infer<typeof RunDetailSchema>

/**
 * The body of POST /internal/runs/:id/changed, which the orchestrator calls after it changes a run. With a `stepId`,
 * one step of the run changed.
 */
export const RunChangedInputSchema = z.strictObject({
  /** What happened, for example started or completed. */
  action: z.string().min(1).max(100),
  stepId: z.string().min(1).max(200).optional(),
  /** The debug session of the run that changed, and not the run itself. */
  debugSessionId: z.uuid().optional(),
})
export type RunChangedInput = z.infer<typeof RunChangedInputSchema>
