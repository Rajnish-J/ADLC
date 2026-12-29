// Debugging a run: how a project tests itself, what its tests said, and why they failed. The text of a failure is evidence,
// so the rules of docs/adr/0011-evidence-of-a-run.md hold for it: it is recorded only when the project allows it, and
// deleted at its end date.
import { isPlainText, looksSecret } from '@adlc/core'
import { z } from 'zod'
import { TestResultSchema } from './evidence.js'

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
