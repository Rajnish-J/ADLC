// Debugging a run: how a project tests itself, what its tests said, and why they failed. The text of a failure is evidence,
// so the rules of docs/adr/0011-evidence-of-a-run.md hold for it: it is recorded only when the project allows it, and
// deleted at its end date.
import { isPlainText, looksSecret } from '@adlc/core'
import { z } from 'zod'
import { ArtifactKindSchema, EvidenceContentSchema, TestResultSchema } from './evidence.js'
import { RunClientIdSchema, RunStatusSchema } from './runs.js'

// How a project tests itself.

/** The test runners whose reports are understood. `junit`: any other one that writes JUnit XML. */
export const TEST_RUNNERS = ['vitest', 'jest', 'playwright', 'pytest', 'junit'] as const
export const TestRunnerSchema = z.enum(TEST_RUNNERS)
export type TestRunner = z.infer<typeof TestRunnerSchema>

const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    // eslint-disable-next-line no-control-regex
    .refine((text) => isPlainText(text) && !/[\u0000-\u001f\u007f]/.test(text), 'Write it in one line.')

/** Whether a path stays below the folder of the project, on every system. */
export function staysInFolder(path: string): boolean {
  return !/^([\\/]|[A-Za-z]:)/.test(path) && !path.split(/[\\/]/).includes('..')
}

const folderPath = line(500).refine(staysInFolder, 'Give a path inside the project, such as reports/junit.xml.')

const TestCommandSchema = z
  .strictObject({
    /** Told apart by it, for example "Unit tests". */
    name: line(100),
    runner: TestRunnerSchema,
    /** What a person would type in the folder. A person has to confirm it before it runs for the first time. */
    command: line(1_000),
    /** The folder it runs in, from the folder of the project. Without it, that folder itself. */
    folder: folderPath.optional(),
    /** Where the command writes its JUnit XML. Only for `junit`: the others are told where to write. */
    report: folderPath.optional(),
  })
  .refine(({ runner, report }) => runner !== 'junit' || report !== undefined, {
    path: ['report'],
    message: 'Say where the command writes its JUnit XML.',
  })
export type TestCommand = z.infer<typeof TestCommandSchema>

export const TEST_COMMANDS_MAX = 10

/** Starts what the tests talk to, for example `npm run dev`. */
const TestServerSchema = z.strictObject({ command: line(1_000), folder: folderPath.optional() })
export type TestServer = z.infer<typeof TestServerSchema>

/** The setting `testing` of a project. */
export const TestSettingsSchema = z
  .strictObject({
    commands: z
      .array(TestCommandSchema)
      .max(TEST_COMMANDS_MAX)
      .refine((commands) => new Set(commands.map(({ name }) => name.toLowerCase())).size === commands.length, {
        message: 'Give each command a name of its own.',
      })
      .default([]),
    /**
     * Started before the tests when the health address does not answer, and stopped after them. Its output is its log.
     */
    server: TestServerSchema.nullable().default(null),
    /** Files that the project's servers write their log to. */
    logFiles: z
      .array(folderPath.refine((path) => !looksSecret(path), 'This file usually holds secrets.'))
      .max(10)
      .default([]),
    /** An address that answers when the project's server and its database work. */
    healthUrl: z
      .url({ protocol: /^https?$/ })
      .max(1_000)
      .refine((url) => !/^[a-z]+:\/\/[^/?#]*@/i.test(url), 'Leave the name and password out of the address.')
      .nullable()
      .default(null),
  })
  .refine(({ server, healthUrl }) => server === null || healthUrl !== null, {
    path: ['healthUrl'],
    message: 'Give the address that answers when the server is ready.',
  })
export type TestSettings = z.infer<typeof TestSettingsSchema>

const NO_TEST_SETTINGS: TestSettings = { commands: [], server: null, logFiles: [], healthUrl: null }

/** What the settings of a project say about its tests. Without a setting, or with one that cannot be read: nothing. */
export const testSettingsOf = (settings: Record<string, unknown>): TestSettings =>
  TestSettingsSchema.safeParse(settings.testing ?? {}).data ?? NO_TEST_SETTINGS

// What the tests said.

const amount = z.int().nonnegative()

/** One run of a test command. */
export const TestRunSchema = z.object({
  id: z.uuid(),
  runId: z.uuid(),
  /** The step in which it ran. */
  stepId: z.string().nullable(),
  runner: TestRunnerSchema,
  /** The name of the command in the settings. */
  name: z.string(),
  /** Null when the project does not record commands, or once it was deleted. */
  command: z.string().nullable(),
  /** The commit that was checked out. */
  commitSha: z.string().nullable(),
  /**
   * Stands for every file as it was, those that are not committed included. Two test runs with the same one ran on the
   * same code. Null when it could not be found out.
   */
  treeHash: z.string().nullable(),
  passed: amount,
  failed: amount,
  skipped: amount,
  /** Test files that could not be loaded. Their tests are in no other number. */
  broken: amount,
  /** Null when it was stopped. */
  exitCode: z.int().nullable(),
  /** Why there are no results, for example because the report is missing. Null when there are. */
  problem: z.string().nullable(),
  /** Whether the health address of the project answered after the tests. Null when nobody asked. */
  isHealthy: z.boolean().nullable(),
  /** Whether only some of the test files ran. When they pass, that says nothing about the others. */
  isPartial: z.boolean(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
})
export type TestRun = z.infer<typeof TestRunSchema>

/**
 * Whether the tests passed. A run without a report, without a test, or with an exit code that says otherwise did not:
 * "nothing failed" is not enough.
 */
export function testsPassed(run: Pick<TestRun, 'passed' | 'failed' | 'broken' | 'exitCode' | 'problem'>): boolean {
  return run.passed > 0 && run.failed === 0 && run.broken === 0 && run.exitCode === 0 && run.problem === null
}

export const TestCaseSchema = z.object({
  testRunId: z.uuid(),
  /** The order in the report. */
  seq: amount,
  /** Null when the file could not be loaded, so none of its tests ran. The status is then `failed`. */
  name: z.string().nullable(),
  file: z.string().nullable(),
  line: z.int().positive().nullable(),
  status: TestResultSchema,
  durationMs: amount.nullable(),
  /** How often it was tried again. A test that passed with one was unstable. */
  retries: amount,
  /** Null for a test that passed at once, when the project does not record output, or once it was deleted. */
  error: z.string().nullable(),
  stack: z.string().nullable(),
  /** The same for the same failure in two runs. See `failureSignature` in @adlc/core. Null without a failure. */
  signature: z.string().nullable(),
})
export type TestCase = z.infer<typeof TestCaseSchema>

// Why they failed.

export const DEBUG_SESSION_STATUSES = ['collecting', 'diagnosing', 'diagnosed', 'resolved', 'dismissed'] as const
export const DebugSessionStatusSchema = z.enum(DEBUG_SESSION_STATUSES)
export type DebugSessionStatus = z.infer<typeof DebugSessionStatusSchema>

/** What started a session: a test command of the run failed, a person asked, or the coding agent asked. */
export const DEBUG_TRIGGERS = ['tests_failed', 'person', 'agent'] as const
export const DebugTriggerSchema = z.enum(DEBUG_TRIGGERS)
export type DebugTrigger = z.infer<typeof DebugTriggerSchema>

/** One investigation. It always belongs to a run. */
export const DebugSessionSchema = z.object({
  id: z.uuid(),
  runId: z.uuid(),
  stepId: z.string().nullable(),
  /** The test run that it is about, if any. */
  testRunId: z.uuid().nullable(),
  trigger: DebugTriggerSchema,
  status: DebugSessionStatusSchema,
  /** Who started it, or whose run it was. Null once the person is deleted. */
  startedBy: z.uuid().nullable(),
  /** Who marked it as solved or dismissed. */
  closedBy: z.uuid().nullable(),
  closedAt: z.iso.datetime().nullable(),
  /** What solved it, in the words of the person. */
  resolution: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type DebugSession = z.infer<typeof DebugSessionSchema>

export const EVIDENCE_SOURCES = ['test', 'request', 'console', 'log', 'command', 'health', 'change'] as const
export const EvidenceSourceSchema = z.enum(EVIDENCE_SOURCES)
export type EvidenceSource = z.infer<typeof EvidenceSourceSchema>

/** One numbered piece of evidence. Causes cite it by its number. */
export const EvidenceRefSchema = z.object({
  number: z.int().positive(),
  source: EvidenceSourceSchema,
  /** Null for what has no time, such as a changed file. */
  at: z.iso.datetime().nullable(),
  /** One line about it, for people. */
  text: z.string(),
  /** The event of the run with all of it. Null when there is none. */
  seq: amount.nullable(),
})
export type EvidenceRef = z.infer<typeof EvidenceRefSchema>

export const CONFIDENCES = ['high', 'medium', 'low'] as const
export const ConfidenceSchema = z.enum(CONFIDENCES)
export type Confidence = z.infer<typeof ConfidenceSchema>

export const CauseSchema = z.object({
  title: z.string(),
  explanation: z.string(),
  confidence: ConfidenceSchema,
  /** The numbers of the evidence that speaks for it. */
  evidence: z.array(z.int().positive()).min(1),
  /** What to look at next to be sure. */
  nextCheck: z.string().nullable(),
})
export type Cause = z.infer<typeof CauseSchema>

/** Why a diagnosis was made without AI: none is set up, the project does not allow it, or it did not answer. */
export const NO_AI_REASONS = ['not_configured', 'not_allowed', 'failed'] as const
export const NoAiReasonSchema = z.enum(NO_AI_REASONS)
export type NoAiReason = z.infer<typeof NoAiReasonSchema>

export const DIAGNOSIS_VERDICTS = ['right', 'wrong'] as const
export const DiagnosisVerdictSchema = z.enum(DIAGNOSIS_VERDICTS)
export type DiagnosisVerdict = z.infer<typeof DiagnosisVerdictSchema>

export const DiagnosisSchema = z
  .object({
    id: z.uuid(),
    sessionId: z.uuid(),
    /** 1 for the first of a session. */
    version: z.int().positive(),
    /** In the order of time. What has no time comes last. */
    timeline: z.array(EvidenceRefSchema),
    /** The most likely one first. Empty when nothing speaks for any. */
    causes: z.array(CauseSchema),
    /** The model that ranked and explained the causes. Null when it was made by rules alone. */
    model: z.string().nullable(),
    noAiReason: NoAiReasonSchema.nullable(),
    /** What a person says about it. */
    verdict: DiagnosisVerdictSchema.nullable(),
    /** Which cause it was, counted from 0, when the verdict is `right`. */
    rightCause: amount.nullable(),
    ratedBy: z.uuid().nullable(),
    ratedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .refine(({ timeline }) => new Set(timeline.map(({ number }) => number)).size === timeline.length, {
    path: ['timeline'],
    message: 'Two pieces of evidence have the same number.',
  })
  .refine(({ timeline, causes }) => causes.every((cause) => citesEvidence(cause, timeline)), {
    path: ['causes'],
    message: 'A cause cites evidence that does not exist.',
  })
  .refine(({ model, noAiReason }) => (model === null) !== (noAiReason === null), {
    path: ['noAiReason'],
    message: 'Name the model, or say why there was none.',
  })
  .refine(({ causes, rightCause }) => rightCause === null || rightCause < causes.length, {
    path: ['rightCause'],
    message: 'There is no such cause.',
  })
export type Diagnosis = z.infer<typeof DiagnosisSchema>

/** Whether a cause cites something, and only what exists. No other cause is ever shown. */
export function citesEvidence(cause: Pick<Cause, 'evidence'>, timeline: Pick<EvidenceRef, 'number'>[]): boolean {
  return cause.evidence.length > 0 && cause.evidence.every((cited) => timeline.some(({ number }) => number === cited))
}

// Requests and answers.

/** How many tests of one run are kept, those that failed first. */
export const TEST_RESULTS_MAX = 2_000
const ERROR_MAX = 10_000
const STACK_MAX = 20_000

const plain = (max: number) => z.string().max(max).refine(isPlainText, 'Not text.')
const count = z.int().nonnegative().max(2_147_483_647)

const ReportedTestSchema = z.strictObject({
  name: plain(1_000).nullable(),
  file: plain(1_000).nullable(),
  line: z.int().positive().max(2_147_483_647).nullable(),
  status: TestResultSchema,
  durationMs: count.nullable(),
  retries: count,
  /** Only when the project records output. */
  error: plain(ERROR_MAX).min(1).optional(),
  /** Only when the project records output. */
  stack: plain(STACK_MAX).min(1).optional(),
  /** From `failureSignature` in @adlc/core. Sent also when the error itself may not be. */
  signature: z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .optional(),
})

/**
 * The body of POST /projects/:key/runs/:id/test-runs, from the window that claimed the run. Send the evidence of the test
 * run first: when tests failed, the diagnosis starts at once.
 */
export const TestReportSchema = z.strictObject({
  clientId: RunClientIdSchema,
  /** Made by the sender. Sent again, it changes nothing. */
  id: z.uuid(),
  stepId: plain(200).min(1).optional(),
  runner: TestRunnerSchema,
  name: line(100),
  /** Only when the project records command lines. */
  command: plain(10_000).min(1).optional(),
  commitSha: z
    .string()
    .regex(/^[0-9a-f]{40,64}$/)
    .nullable(),
  treeHash: z
    .string()
    .regex(/^[0-9a-f]{40,64}$/)
    .nullable(),
  /** Of all tests, also of those that are not in `results`. */
  counts: z.strictObject({ passed: count, failed: count, skipped: count, broken: count }),
  exitCode: z.int().min(-2_147_483_648).max(2_147_483_647).nullable(),
  problem: plain(1_000).min(1).nullable(),
  isHealthy: z.boolean().nullable(),
  /** Whether only some of the test files ran. When they pass, that says nothing about the others. */
  isPartial: z.boolean(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  results: z.array(ReportedTestSchema).max(TEST_RESULTS_MAX),
})
export type TestReport = z.infer<typeof TestReportSchema>

/** The answer of POST /projects/:key/runs/:id/test-runs. */
export const TestReportReceiptSchema = z.object({
  testRun: TestRunSchema,
  /** The session that looks for the cause. Null when the tests passed. */
  sessionId: z.uuid().nullable(),
})
export type TestReportReceipt = z.infer<typeof TestReportReceiptSchema>

/** The query of GET /projects/:key/debug/sessions. The newest come first. */
export const DebugSessionListQuerySchema = z.object({
  runId: z.uuid().optional(),
  status: DebugSessionStatusSchema.optional(),
  /** The number of a story, for the sessions of its runs. */
  story: z.coerce.number().int().positive().max(2_147_483_647).optional(),
  /** Only the sessions of the person's own runs. */
  mine: z.stringbool().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** The id of the last session of the page before. */
  before: z.uuid().optional(),
})
export type DebugSessionListQuery = z.infer<typeof DebugSessionListQuerySchema>

/** What a session is about, for a list and for the top of its page. */
export const DebugSessionSummarySchema = z.object({
  session: DebugSessionSchema,
  /** `userId`: who started the run. Null once the person is deleted. */
  run: z.object({ workflowName: z.string(), status: RunStatusSchema, userId: z.uuid().nullable() }),
  /** Null when the run has none. */
  story: z.object({ key: z.string(), number: z.int().positive(), title: z.string() }).nullable(),
  testRun: TestRunSchema.nullable(),
  /** The first test that failed. */
  failure: z.object({ name: z.string().nullable(), file: z.string().nullable() }).nullable(),
  /** The most likely cause of the latest diagnosis. Null without one, or when the person may not read output. */
  cause: CauseSchema.pick({ title: true, confidence: true }).nullable(),
})
export type DebugSessionSummary = z.infer<typeof DebugSessionSummarySchema>

export const DebugSessionListSchema = z.object({
  sessions: z.array(DebugSessionSummarySchema),
  /** Pass it as `before` for the next page. Null on the last one. */
  nextCursor: z.uuid().nullable(),
})
export type DebugSessionList = z.infer<typeof DebugSessionListSchema>

/** For how many days after its last sign a test is called flaky. */
export const FLAKY_DAYS = 30

/**
 * A test that both passed and failed on the same code: through a retry, or in two runs of it. The numbers are of the
 * versions of the code on which that happened. The environment can be the reason too, so this never replaces a cause.
 */
export const FlakyTestSchema = z.object({
  runner: TestRunnerSchema,
  file: z.string().nullable(),
  name: z.string(),
  runs: amount,
  /** How many of the runs it failed in, those that passed at another try included. */
  failed: amount,
  /** When it was first seen to be flaky. */
  since: z.iso.datetime(),
  lastSeen: z.iso.datetime(),
})
export type FlakyTest = z.infer<typeof FlakyTestSchema>

/** The answer of GET /projects/:key/debug/flaky-tests. The latest sign comes first. */
export const FlakyTestListSchema = z.object({ tests: z.array(FlakyTestSchema) })
export type FlakyTestList = z.infer<typeof FlakyTestListSchema>

/** A session of another run of the project about the same failure. */
export const SeenBeforeSchema = z.object({
  sessionId: z.uuid(),
  status: DebugSessionStatusSchema,
  /** What solved it. */
  resolution: z.string().nullable(),
  workflowName: z.string(),
  story: z.object({ key: z.string(), title: z.string() }).nullable(),
  createdAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
})
export type SeenBefore = z.infer<typeof SeenBeforeSchema>

/** The answer of GET /projects/:key/debug/sessions/:id/similar: what was learned from failures with a like meaning. */
export const SimilarFailuresSchema = z.object({
  /** False without an embedding model, or when the project does not send evidence to the AI provider. */
  isSearched: z.boolean(),
  /** The most alike first. Memory items that were proposed when a failure was solved. */
  items: z.array(
    z.object({
      memoryId: z.uuid(),
      title: z.string(),
      content: z.string(),
      /** Whether a lead accepted it. */
      isAccepted: z.boolean(),
      story: z.object({ key: z.string(), title: z.string() }).nullable(),
      /** The session that was solved, while it exists. */
      sessionId: z.uuid().nullable(),
    }),
  ),
})
export type SimilarFailures = z.infer<typeof SimilarFailuresSchema>

/** The answer of GET /projects/:key/debug/sessions/:id. */
export const DebugSessionDetailSchema = DebugSessionSummarySchema.extend({
  /** At most 100, in the order of the report. */
  failures: z.array(TestCaseSchema),
  /**
   * The latest one first. Empty while the first is being made, when the evidence was deleted, and for a person who may not
   * read output: a diagnosis quotes it.
   */
  diagnoses: z.array(DiagnosisSchema),
  /** The same failure in other runs. The solved ones first, then the newest. */
  seenBefore: z.array(SeenBeforeSchema),
  /** The failed tests that are known to be flaky. */
  flaky: z.array(FlakyTestSchema),
  /** Whether the person may read output, logs and what quotes them. */
  canReadOutput: z.boolean(),
  /** Whether the person may ask again, rate and close. */
  canWork: z.boolean(),
})
export type DebugSessionDetail = z.infer<typeof DebugSessionDetailSchema>

/** The body of POST /projects/:key/debug/sessions. */
export const StartDebugSessionInputSchema = z.strictObject({
  runId: z.uuid(),
  stepId: plain(200).min(1).optional(),
  /** Without it, the evidence of the step or of the whole run is looked at. */
  testRunId: z.uuid().optional(),
  /** `agent`: the coding agent asked, not the person. */
  trigger: z.enum(['person', 'agent']).default('person'),
})
export type StartDebugSessionInput = z.infer<typeof StartDebugSessionInputSchema>

/** The body of POST /projects/:key/debug/sessions/:id/rating. */
export const RateDiagnosisInputSchema = z
  .strictObject({
    diagnosisId: z.uuid(),
    /** Null takes the rating back. */
    verdict: DiagnosisVerdictSchema.nullable(),
    /** Which cause it was, counted from 0. */
    rightCause: amount.max(100).optional(),
  })
  .refine(({ verdict, rightCause }) => (verdict === 'right') === (rightCause !== undefined), {
    path: ['rightCause'],
    message: 'Say which cause was the right one.',
  })
export type RateDiagnosisInput = z.infer<typeof RateDiagnosisInputSchema>

/** The body of POST /projects/:key/debug/sessions/:id/close. */
export const CloseDebugSessionInputSchema = z.strictObject({
  status: z.enum(['resolved', 'dismissed']),
  /** What solved it. */
  resolution: plain(2_000).trim().min(1).optional(),
  /**
   * Whether to propose the cause and the solution for the memory of the project, which every member reads. Only when it is
   * resolved and there is a resolution. The same failure is proposed once.
   */
  remember: z.boolean().default(true),
})
export type CloseDebugSessionInput = z.infer<typeof CloseDebugSessionInputSchema>

/** The answer of GET /projects/:key/debug/sessions/:id/evidence/:number: one piece of evidence in full. */
export const EvidenceDetailSchema = z.object({
  evidence: EvidenceRefSchema,
  /** Null when there is no more than the line in `evidence`, or when it was deleted. */
  content: z.string().nullable(),
  kind: ArtifactKindSchema.nullable(),
  /** What the event says about its content. Null without content. */
  status: EvidenceContentSchema.shape.status.nullable(),
  /** Whether the middle was left out when it was recorded. */
  truncated: z.boolean(),
})
export type EvidenceDetail = z.infer<typeof EvidenceDetailSchema>
