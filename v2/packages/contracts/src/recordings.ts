// The recording of a run: its events in order, how complete they are, what can be told from them, and how two runs
// compare. A recording is the evidence of a run and not a copy of it. See docs/adr/0012-replay-of-a-run.md.
import { z } from 'zod'
import { ADLC_HARNESS } from './codingAgent.js'
import { ArtifactKindSchema, EvidenceCaptureSchema } from './evidence.js'
import { RunEventSchema, type RunEvent } from './runEvents.js'
import { EXTENSION_ID, RunChangesSchema, RunClientIdSchema, RunSchema, RunStatusSchema, RunStepSchema } from './runs.js'
import { HarnessIdSchema } from './workflowSpec.js'

/** The coding agents that tell which tools and commands they use. For the others only git and the platform speak. */
export const REPORTING_HARNESSES: readonly string[] = ['claude-code', ADLC_HARNESS]

const count = z.int().nonnegative()

/**
 * How complete a recording is. What an agent does not report, what a person paused and what was deleted are three
 * different things, so each has a field of its own.
 */
export const RecordingCompletenessSchema = z.object({
  /** The coding agents that worked on the run, and whether they report their tools and commands. */
  agents: z.array(z.object({ harness: z.string(), reportsTools: z.boolean() })),
  /** `extended`: command lines and output were recorded as well. */
  capture: EvidenceCaptureSchema,
  /** How often a person paused the recording. */
  pauses: count,
  /** Whether a person deleted the evidence of the run. */
  isDeleted: z.boolean(),
  /** How many outputs are gone because their time was over. */
  expired: count,
})
export type RecordingCompleteness = z.infer<typeof RecordingCompletenessSchema>

export const RECORDING_PAGE_SIZE = 30
export const RECORDING_PAGE_SIZE_MAX = 100

/** The query of GET /projects/:key/recordings. */
export const RecordingListQuerySchema = z.strictObject({
  story: z.coerce.number().int().positive().max(999_999_999).optional(),
  /** The coding agent that worked on it. */
  agent: HarnessIdSchema.optional(),
  /** The name of the workflow, as it was when the run started. */
  workflow: z.string().min(1).max(200).optional(),
  result: RunStatusSchema.optional(),
  /** A part of the path of a file that changed. */
  file: z.string().min(1).max(1_000).optional(),
  /** Only runs in which a command failed. */
  failedCommand: z.stringbool().optional(),
  limit: z.coerce.number().int().min(1).max(RECORDING_PAGE_SIZE_MAX).default(RECORDING_PAGE_SIZE),
  /** The `nextCursor` of the page before this one. */
  before: z.uuid().optional(),
})
export type RecordingListQuery = z.infer<typeof RecordingListQuerySchema>

const StoryRefSchema = z.object({ key: z.string(), number: z.int(), title: z.string() })

/** A run, as the list and the comparison show it. */
export const RecordingSummarySchema = z.object({
  run: RunSchema.omit({ specSnapshot: true, pendingApproval: true, clientId: true }),
  story: StoryRefSchema.nullable(),
  /** The most often that the run did one agent step. More than 1 means that work was sent back. */
  attempts: count,
  events: count,
  completeness: RecordingCompletenessSchema,
})
export type RecordingSummary = z.infer<typeof RecordingSummarySchema>

/** The answer of GET /projects/:key/recordings. */
export const RecordingListSchema = z.object({
  /** Newest first. */
  recordings: z.array(RecordingSummarySchema),
  /** The names of the workflows of all runs of the project, for the filter. */
  workflows: z.array(z.string()),
  nextCursor: z.uuid().nullable(),
})
export type RecordingList = z.infer<typeof RecordingListSchema>

// Patterns: mistakes that rules can find.

export const RUN_PATTERNS = [
  'command_failed_again',
  'file_edited_again',
  'tests_removed',
  'plan_not_followed',
  'gate_failed_again',
] as const
export const RunPatternKindSchema = z.enum(RUN_PATTERNS)
export type RunPatternKind = z.infer<typeof RunPatternKindSchema>

/** The numbers of the events that show it. */
const seqs = z.array(count)

export const RunPatternSchema = z.object({
  kind: RunPatternKindSchema,
  /** What it is about: a command, a file or a gate. The same subject in another run is the same mistake. */
  subject: z.string(),
  /** One sentence for people. It never names a person. */
  text: z.string(),
  /** The agent of the project whose step it was. Null when no single one can be named. */
  agentSlug: z.string().nullable(),
  seqs,
})
export type RunPattern = z.infer<typeof RunPatternSchema>

export const SUMMARY_PARTS = ['done', 'wrong', 'left'] as const
/** One sentence about a run. It is there only with the events it comes from. */
export const SummarySentenceSchema = z.object({
  /** What was done, what went wrong, or what was left. */
  part: z.enum(SUMMARY_PARTS),
  text: z.string(),
  seqs: seqs.min(1),
})
export type SummarySentence = z.infer<typeof SummarySentenceSchema>

/** The answer of GET /projects/:key/runs/:id/recording/insights. Both are made by rules, without AI. */
export const RecordingInsightsSchema = z.object({
  summary: z.array(SummarySentenceSchema),
  patterns: z.array(RunPatternSchema),
})
export type RecordingInsights = z.infer<typeof RecordingInsightsSchema>

/** The answer of POST /projects/:key/runs/:id/recording/summary: the facts in the words of the AI provider. */
export const WrittenSummarySchema = z.object({ summary: z.array(SummarySentenceSchema) })
export type WrittenSummary = z.infer<typeof WrittenSummarySchema>

/** How many of the latest runs are looked at for mistakes that come back. */
export const PATTERN_RUNS_MAX = 50

/** The same mistake in several runs. */
export const RecurringPatternSchema = z.object({
  kind: RunPatternKindSchema,
  subject: z.string(),
  /** From the latest run that has it. */
  text: z.string(),
  agentSlugs: z.array(z.string()),
  harnesses: z.array(z.string()),
  workflows: z.array(z.string()),
  /** The runs that have it, newest first, each with the first event that shows it. */
  runs: z.array(z.object({ id: z.uuid(), seq: count.nullable(), createdAt: z.iso.datetime() })),
})
export type RecurringPattern = z.infer<typeof RecurringPatternSchema>

/** The answer of GET /projects/:key/recordings/patterns. */
export const RecurringPatternListSchema = z.object({
  /** How many runs were looked at. */
  runs: count,
  /** The most frequent first. Only what happened in more than one run, and every test that was removed. */
  patterns: z.array(RecurringPatternSchema),
})
export type RecurringPatternList = z.infer<typeof RecurringPatternListSchema>

// One recording.

/** The answer of GET /projects/:key/runs/:id/recording/about: everything but the events. */
export const RecordingAboutSchema = z.object({
  ...RecordingSummarySchema.shape,
  steps: z.array(RunStepSchema),
  changes: RunChangesSchema.nullable(),
  /** The steps whose files the extension saved, and until when it keeps them. */
  saved: z.array(z.object({ stepId: z.string(), until: z.iso.datetime() })),
  /** The newer runs that tried again from this one. */
  retries: z.array(z.object({ id: z.uuid(), fromStepId: z.string().nullable(), status: RunStatusSchema })),
  /** Whether the person may read output. */
  canReadOutput: z.boolean(),
  /** Whether the person may start a run on the story. */
  canRetry: z.boolean(),
  /** Whether they may see how good the coding agents are. */
  canSeeScores: z.boolean(),
})
export type RecordingAbout = z.infer<typeof RecordingAboutSchema>

export const RECORDING_EVENTS_MAX = 2_000

/** The query of GET /projects/:key/runs/:id/recording. */
export const RecordingQuerySchema = z.strictObject({
  /** The number of the last event you have. Without it, the recording starts at its beginning. */
  after: z.coerce.number().int().min(0).max(2_147_483_647).optional(),
  limit: z.coerce.number().int().min(1).max(RECORDING_EVENTS_MAX).default(RECORDING_EVENTS_MAX),
})
export type RecordingQuery = z.infer<typeof RecordingQuerySchema>

/** The answer of GET /projects/:key/runs/:id/recording. */
export const RecordingPageSchema = z.object({
  /** In the order in which they were recorded. */
  events: z.array(RunEventSchema),
  /** Send it as `after` to go on. Null when there is nothing more now. */
  nextAfter: count.nullable(),
})
export type RecordingPage = z.infer<typeof RecordingPageSchema>

/** The answer of GET /projects/:key/runs/:id/recording/events/:seq/content. */
export const EventContentSchema = z.object({
  /** Null when it was never stored or is gone. */
  content: z.string().nullable(),
  kind: ArtifactKindSchema.nullable(),
  status: z.enum(['kept', 'withheld', 'expired']).nullable(),
  truncated: z.boolean(),
})
export type EventContent = z.infer<typeof EventContentSchema>

/** The answer of GET /projects/:key/runs/:id/recording/export: a file for people and programs, without secrets. */
export const RecordingExportSchema = z.object({
  format: z.literal('adlc-recording'),
  version: z.literal(1),
  exportedAt: z.iso.datetime(),
  ...RecordingAboutSchema.omit({ canReadOutput: true, canRetry: true, canSeeScores: true, saved: true }).shape,
  events: z.array(RunEventSchema),
  /** The output of events by their number. Null for a person who may not read output. */
  contents: z.record(z.string(), z.string()).nullable(),
  /** Whether output was left out because the file would be too large. */
  contentsTruncated: z.boolean(),
})
export type RecordingExport = z.infer<typeof RecordingExportSchema>

/** Events that a person rarely looks for. A page counts them and folds them away. A failed one is never quiet. */
const QUIET: ReadonlySet<RunEvent['type']> = new Set([
  'session.started',
  'harness.opened',
  'agent.started',
  'agent.stopped',
  'skill.used',
  'tool.called',
  'memory.read',
  'turn.stopped',
  'nudge',
  'usage',
  'log.captured',
  'files.saved',
])
export const isQuiet = (event: Pick<RunEvent, 'type' | 'tool' | 'path'>): boolean =>
  QUIET.has(event.type) && !isAgentEdit(event)

/** The tools with which coding agents change a file. */
export const EDIT_TOOLS: readonly string[] = [
  ...['Edit', 'MultiEdit', 'Write', 'NotebookEdit'],
  // Of the coding agent of ADLC.
  ...['edit_file', 'multi_edit', 'write_file', 'apply_patch', 'delete_file', 'move_file', 'copy_file'],
]

/** Whether the agent changed this file itself, as it says. Git says it once more at the end of the step. */
export const isAgentEdit = ({ type, tool, path }: Pick<RunEvent, 'type' | 'tool' | 'path'>): boolean =>
  type === 'tool.called' && path !== null && tool !== null && EDIT_TOOLS.includes(tool)

/** Whether the event says that something went wrong. */
export function isFailure({ type, data }: Pick<RunEvent, 'type' | 'data'>): boolean {
  if (type === 'tool.failed' || type === 'browser.request') return true
  if (type === 'command.finished') return data.exitCode !== 0
  if (type === 'test.finished') return data.result === 'failed'
  if (type === 'gate.evaluated') return data.pass === false
  if (type === 'approval.decided') return data.approved === false
  if (type === 'browser.console') return data.level === 'error'
  return type === 'step.completed' && (data.status === 'failed' || data.status === 'blocked')
}

/**
 * The events in the order in which they happened. The platform numbers them as they arrive, and what the agent did in a
 * step can arrive after the platform wrote that the step is over. Such an event goes before the end of its step.
 */
export function inOrder<Event extends Pick<RunEvent, 'type' | 'stepId'>>(events: readonly Event[]): Event[] {
  const last = new Map<string, number>()
  events.forEach(({ stepId }, at) => stepId !== null && last.set(stepId, at))
  const held = new Map<number, Event[]>()
  const ordered: Event[] = []
  events.forEach((event, at) => {
    const until = event.type === 'step.completed' && event.stepId !== null ? last.get(event.stepId)! : at
    if (until > at) held.set(until, [...(held.get(until) ?? []), event])
    else ordered.push(event)
    ordered.push(...(held.get(at) ?? []))
  })
  return ordered
}

// Two runs.

/** The query of GET /projects/:key/recordings/compare. */
export const CompareQuerySchema = z.strictObject({ a: z.uuid(), b: z.uuid() })
export type CompareQuery = z.infer<typeof CompareQuerySchema>

const ComparedStepSchema = z.object({
  status: RunStepSchema.shape.status,
  gatePass: z.boolean().nullable(),
  durationMs: count.nullable(),
  /** Whether it was taken over from an earlier run and not done in this one. */
  isTakenOver: z.boolean(),
})

const TestTotalsSchema = z.object({ runs: count, passed: count, failed: count, skipped: count })

const ComparedRunSchema = z.object({
  ...RecordingSummarySchema.shape,
  /** Null while the run goes on. */
  durationMs: count.nullable(),
  /** The totals of its last test run, and how many there were. Null when no tests ran. */
  tests: TestTotalsSchema.nullable(),
})

const FileCountsSchema = z.object({ additions: count, deletions: count })

/** The answer of GET /projects/:key/recordings/compare. */
export const RunComparisonSchema = z.object({
  a: ComparedRunSchema,
  b: ComparedRunSchema,
  isSameStory: z.boolean(),
  /** False for runs of different workflows. Then `steps` is empty, and there is no first difference. */
  stepsMatch: z.boolean(),
  steps: z.array(
    z.object({
      stepId: z.string(),
      label: z.string(),
      a: ComparedStepSchema.nullable(),
      b: ComparedStepSchema.nullable(),
    }),
  ),
  /** Where the runs went apart: the first edit, command, test or decision that is not the same. */
  firstDifference: z
    .object({
      stepId: z.string().nullable(),
      /** Null when that run did nothing more in the step. */
      a: RunEventSchema.nullable(),
      b: RunEventSchema.nullable(),
    })
    .nullable(),
  files: z.array(z.object({ path: z.string(), a: FileCountsSchema.nullable(), b: FileCountsSchema.nullable() })),
})
export type RunComparison = z.infer<typeof RunComparisonSchema>

/** The most characters of a history for an agent: 2,000 tokens of three characters. */
export const RUN_HISTORY_MAX = 6_000

/** The answer of GET /projects/:key/runs/:id/history, for the tool `adlc_get_run_history`. */
export const RunHistorySchema = z.object({ text: z.string().max(RUN_HISTORY_MAX) })
export type RunHistory = z.infer<typeof RunHistorySchema>

// Trying again.

/** How many days the extension keeps the files of a step. */
export const SAVED_FILES_DAYS = 30

/** The body of POST /projects/:key/runs/:id/retry. It starts a new run from a step of an earlier one. */
export const RetryRunInputSchema = z.strictObject({
  fromStepId: z.string().min(1).max(200),
  /** What to do differently this time. Only the first step of the new run gets it. */
  instruction: z.string().trim().min(1).max(4_000).optional(),
  /** Another coding agent, for the steps that do not name one. */
  harness: HarnessIdSchema.optional(),
  model: z.string().min(1).max(120).optional(),
  /** `same`: the workflow as it was in the first run. `current`: as it is now. */
  workflow: z.enum(['same', 'current']).default('same'),
  clientId: RunClientIdSchema.optional(),
})
export type RetryRunInput = z.input<typeof RetryRunInputSchema>

/** Puts the files of a step into a new folder. The extension asks the person first. */
export function restoreLinkFor(projectKey: string, runId: string, stepId: string): string {
  const query = Object.entries({ project: projectKey, run: runId, step: stepId })
  return `vscode://${EXTENSION_ID}/restore?${query.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')}`
}
