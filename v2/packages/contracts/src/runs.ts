// Runs: one execution of a workflow, with its steps, assignments, verdicts, changes and feedback.
import { z } from 'zod'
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

/** What a paused run waits for. */
export const PendingApprovalSchema = z.object({
  stepId: z.string(),
  /** An agent's plan, or an approval step of the workflow. */
  kind: z.enum(['plan', 'approval']),
  question: z.string(),
  /** What is being approved, for example the text of the plan. */
  context: z.string().nullable(),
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
  /** What the harness receives. The harness protocol (#30) defines the fields. */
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

/** Everything a run changed since the commit it started from. */
export const RunChangesSchema = z.object({
  runId: z.uuid(),
  branch: z.string().nullable(),
  baseSha: z.string().nullable(),
  headSha: z.string().nullable(),
  files: z.array(ChangedFileSchema),
  additions: z.int().nonnegative(),
  deletions: z.int().nonnegative(),
  commits: z.array(RunCommitSchema),
  patch: z.string().nullable(),
  /** True when the patch was too large and was cut. */
  patchTruncated: z.boolean(),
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

// The gateway's run endpoints (/api/v1/projects/:key/runs).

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
export const ClaimRunInputSchema = z.strictObject({ clientId: RunClientIdSchema })
export type ClaimRunInput = z.infer<typeof ClaimRunInputSchema>

/** The body of POST /projects/:key/runs/:id/cancel. It may be left out. */
export const CancelRunInputSchema = z.strictObject({ reason: z.string().trim().min(1).max(2_000).optional() })
export type CancelRunInput = z.infer<typeof CancelRunInputSchema>

/** The body of POST /projects/:key/runs/:id/approval. */
export const ApproveRunInputSchema = z.strictObject({
  /** The paused step being decided, so that a later pause is never approved by mistake. */
  stepId: z.string().min(1).max(200),
  approved: z.boolean(),
  comment: z.string().trim().min(1).max(2_000).optional(),
})
export type ApproveRunInput = z.infer<typeof ApproveRunInputSchema>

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
})
export type RunChangedInput = z.infer<typeof RunChangedInputSchema>
