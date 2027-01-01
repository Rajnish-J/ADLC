// Evidence of a run: what a coding agent did, as the VS Code extension saw it. What is captured, who sees it and how long
// it is kept is decided in docs/adr/0011-evidence-of-a-run.md.
import { isPlainText, looksSecret, redactText } from '@adlc/core'
import { z } from 'zod'
import { ContextMissingSchema, ContextPurposeSchema } from './codeContext.js'
import { ChangedFileSchema, FileChangeStatusSchema, RunClientIdSchema, RunCommitSchema } from './runs.js'

/** `basic`: only facts. `extended`: also command lines, output, logs and what the browser reports. */
export const EVIDENCE_CAPTURES = ['basic', 'extended'] as const
export const EvidenceCaptureSchema = z.enum(EVIDENCE_CAPTURES)
export type EvidenceCapture = z.infer<typeof EvidenceCaptureSchema>

export const EVIDENCE_DAYS_DEFAULT = 30
export const EVIDENCE_DAYS_MAX = 90

/** The settings of a project about evidence. They are saved in its settings, each under its own name. */
export const EvidenceSettingsSchema = z.object({
  evidenceCapture: EvidenceCaptureSchema,
  /** Whether evidence may be sent to the AI provider. It then leaves the platform. */
  evidenceToAi: z.boolean(),
  /** How many days long content is kept. A change counts for what is captured after it. */
  evidenceDays: z.int().min(1).max(EVIDENCE_DAYS_MAX),
})
export type EvidenceSettings = z.infer<typeof EvidenceSettingsSchema>

/** What the settings of a project say about evidence. Without a setting, or with one that cannot be read, the safe one. */
export function evidenceSettingsOf(settings: Record<string, unknown>): EvidenceSettings {
  const { evidenceCapture, evidenceToAi, evidenceDays } = EvidenceSettingsSchema.shape
  return {
    evidenceCapture: evidenceCapture.safeParse(settings.evidenceCapture).data ?? 'basic',
    evidenceToAi: evidenceToAi.safeParse(settings.evidenceToAi).data ?? false,
    evidenceDays: evidenceDays.safeParse(settings.evidenceDays).data ?? EVIDENCE_DAYS_DEFAULT,
  }
}

const text = (max: number) => z.string().min(1).max(max).refine(isPlainText, 'Not text.')
const duration = z.int().nonnegative().max(2_147_483_647).optional()

const about = {
  /** Made by the sender. The same id counts once in a run, so a batch can be sent again. */
  id: z.uuid(),
  /** When it happened, by the clock of the sender. */
  at: z.iso.datetime(),
  stepId: text(200).optional(),
  agentName: text(200).optional(),
}

/** Long text about the event. More than 100,000 characters are cut in the middle. */
const content = {
  content: z.string().min(1).optional(),
  /** There was content, but it was not sent: no text, or from a file that usually holds secrets. */
  contentWithheld: z.literal(true).optional(),
}

const tokenCount = z.int().nonnegative().max(2_147_483_647).optional()
const contextCount = z.int().nonnegative().max(1_000_000)

const tool = { ...about, tool: text(200), path: text(1_000).optional(), durationMs: duration }

export const CONSOLE_LEVELS = ['debug', 'info', 'warning', 'error'] as const
const level = z.enum(CONSOLE_LEVELS)

export const TEST_RESULTS = ['passed', 'failed', 'skipped'] as const
export const TestResultSchema = z.enum(TEST_RESULTS)
export type TestResult = z.infer<typeof TestResultSchema>

/** One fact about a run. There is no field for the input of a tool, a header, or the body of a request. */
export const EvidenceItemSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('tool.called'), ...tool }),
  z.strictObject({ type: z.literal('tool.failed'), ...tool }),
  z.strictObject({
    type: z.literal('file.changed'),
    ...about,
    path: text(1_000),
    change: FileChangeStatusSchema.optional(),
  }),
  z.strictObject({
    type: z.literal('command.finished'),
    ...about,
    /** Null when it was stopped before it ended. */
    exitCode: z.int().min(-2_147_483_648).max(4_294_967_295).nullable(),
    /** The tool of the coding agent that ran it. Left out for a command that ADLC ran, such as the tests. */
    tool: text(200).optional(),
    durationMs: duration,
    command: text(10_000).optional(),
    ...content,
  }),
  z.strictObject({
    type: z.literal('test.finished'),
    ...about,
    name: text(1_000),
    result: TestResultSchema,
    path: text(1_000).optional(),
    durationMs: duration,
    ...content,
  }),
  z.strictObject({ type: z.literal('log.captured'), ...about, path: text(1_000).optional(), ...content }),
  z.strictObject({ type: z.literal('browser.console'), ...about, level, ...content }),
  z.strictObject({
    type: z.literal('browser.request'),
    ...about,
    method: z.string().regex(/^[A-Z]{1,20}$/),
    url: text(4_000),
    /** Null when there was no answer. */
    status: z.int().min(100).max(599).nullable(),
    /** Until the answer. The event is at the moment when it was sent. */
    durationMs: duration,
  }),
  // The person stopped the recording for a while. What happened in between is not known.
  z.strictObject({ type: z.literal('capture.paused'), ...about }),
  z.strictObject({ type: z.literal('capture.resumed'), ...about }),
  // What the platform prepared for a step, or why the step started without it.
  z.strictObject({
    type: z.literal('context.given'),
    ...about,
    purpose: ContextPurposeSchema,
    packageId: z.uuid(),
    pieces: contextCount,
    tokens: contextCount,
    changed: contextCount,
    /** Where the open folder is in the repository, such as `web/`. The paths of the other events start there. */
    folder: text(1_000).optional(),
  }),
  z.strictObject({
    type: z.literal('context.missing'),
    ...about,
    purpose: ContextPurposeSchema,
    reason: ContextMissingSchema,
  }),
  // One request of a coding agent to a model. Only the one of ADLC tells it. A provider that does not count leaves out the
  // tokens, and they are not zero then.
  z.strictObject({
    type: z.literal('usage'),
    ...about,
    model: text(300),
    tokensIn: tokenCount,
    tokensOut: tokenCount,
    durationMs: duration,
  }),
  // The extension keeps the files as they were at the start of the step, on the computer only.
  z.strictObject({ type: z.literal('files.saved'), ...about }),
])
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>

export const EVIDENCE_BATCH_MAX = 200
/** How large the body of a batch may be. */
export const EVIDENCE_BATCH_MAX_BYTES = 2 * 1024 * 1024

/** The body of POST /projects/:key/runs/:id/evidence, from the window that claimed the run. */
export const EvidenceBatchSchema = z.strictObject({
  clientId: RunClientIdSchema,
  /** In the order in which they happened. */
  items: z.array(EvidenceItemSchema).min(1).max(EVIDENCE_BATCH_MAX),
})
export type EvidenceBatch = z.infer<typeof EvidenceBatchSchema>

/** The answer of POST /projects/:key/runs/:id/evidence. */
export const EvidenceReceiptSchema = z.object({
  /** How many items were new. The others were there already. */
  added: z.int().nonnegative(),
})
export type EvidenceReceipt = z.infer<typeof EvidenceReceiptSchema>

/** Whether a project has to switch extended capture on before it takes the item. */
export function isExtendedEvidence(item: EvidenceItem): boolean {
  if (item.type === 'log.captured' || item.type === 'browser.console' || item.type === 'browser.request') return true
  return 'command' in item || 'content' in item || 'contentWithheld' in item
}

const namesSecretFile = (command: string) => command.split(/[\s"'`=<>|;&()]+/).some(looksSecret)

/** The short texts of an item that come from the work, or that anyone could have named. */
const REDACTED = ['agentName', 'tool', 'path', 'command', 'name', 'url', 'model'] as const

/**
 * The item as it may be sent or stored. The extension calls it before sending, with the values of the `.env` files of the
 * folder, and the API before storing.
 */
export function redactEvidence(item: EvidenceItem, values: readonly string[] = []): EvidenceItem {
  const clean = { ...item }
  const texts = clean as Partial<Record<(typeof REDACTED)[number], string>>
  for (const name of REDACTED) if (texts[name] !== undefined) texts[name] = redactText(texts[name], values) || '***'
  if ('content' in clean && clean.content !== undefined) {
    const { content: found, ...rest } = clean
    const fromSecretFile =
      ('path' in item && item.path !== undefined && looksSecret(item.path)) ||
      ('command' in item && item.command !== undefined && namesSecretFile(item.command))
    const kept = fromSecretFile ? null : redactText(found, values)
    // Text that was only the codes of a terminal is nothing.
    return kept === '' ? rest : kept === null ? { ...rest, contentWithheld: true } : { ...rest, content: kept }
  }
  return clean
}

/** The start and the end of a text that is too long, which say more than the middle. */
export function cutMiddle(text: string, max = ARTIFACT_MAX_LENGTH): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false }
  const half = Math.floor(max / 2)
  // Not between the halves of a surrogate pair.
  const start = text.slice(0, half).replace(/[\ud800-\udbff]$/, '')
  const end = text.slice(-half).replace(/^[\udc00-\udfff]/, '')
  const left = text.length - start.length - end.length
  return { text: `${start}\n[... ${left} characters left out ...]\n${end}`, truncated: true }
}

/** What long content is: the output of a command or test, lines of a log, or the console of a browser. */
export const ARTIFACT_KINDS = ['output', 'log', 'console'] as const
export const ArtifactKindSchema = z.enum(ARTIFACT_KINDS)
export type ArtifactKind = z.infer<typeof ArtifactKindSchema>

/** Longer content is cut to this many characters. */
export const ARTIFACT_MAX_LENGTH = 100_000

/** Long content of an event, kept apart from it so that it can be deleted earlier. */
export const ArtifactSchema = z.object({
  id: z.uuid(),
  runId: z.uuid(),
  /** The event it belongs to. */
  seq: z.int().nonnegative(),
  kind: ArtifactKindSchema,
  /** The bytes of what is kept. */
  size: z.int().nonnegative(),
  /** The SHA-256 of what is kept, in hex. */
  hash: z.string(),
  /** Whether it was longer and was cut in the middle. */
  truncated: z.boolean(),
  createdAt: z.iso.datetime(),
  /** When it is deleted. */
  expiresAt: z.iso.datetime(),
})
export type Artifact = z.infer<typeof ArtifactSchema>

/**
 * What an event says about its content, as `content` in its data. `withheld`: it could hold secrets, so it was never
 * stored. `expired`: it was deleted at its end date.
 */
export const EvidenceContentSchema = z.object({
  status: z.enum(['kept', 'withheld', 'expired']),
  /** The artifact. Null when there never was one. */
  artifactId: z.uuid().nullable(),
  kind: ArtifactKindSchema,
  truncated: z.boolean(),
})
export type EvidenceContent = z.infer<typeof EvidenceContentSchema>

// What a run changed, as git sees it. It works for every coding agent, because it does not need its help.

/** How many files and commits a report can name. */
export const CHANGED_FILES_MAX = 2_000
export const RUN_COMMITS_MAX = 100
/** A longer patch is cut at the end of a file. */
export const PATCH_MAX_LENGTH = 500_000

/**
 * The body of POST /projects/:key/runs/:id/changes, from the window that claimed the run: everything that changed in the
 * folder since the run began there. Each report replaces the one before.
 */
export const ReportChangesInputSchema = z.strictObject({
  clientId: RunClientIdSchema,
  /** Null when no branch is checked out. */
  branch: z.string().min(1).max(255).nullable(),
  baseSha: z
    .string()
    .regex(/^[0-9a-f]{40,64}$/)
    .nullable(),
  headSha: z
    .string()
    .regex(/^[0-9a-f]{40,64}$/)
    .nullable(),
  files: z.array(z.strictObject({ ...ChangedFileSchema.shape, path: text(1_000) })).max(CHANGED_FILES_MAX),
  /** Whether more files changed than the report names. */
  filesTruncated: z.boolean(),
  /** Of all files, also of those that are not named. */
  additions: z.int().nonnegative().max(2_147_483_647),
  deletions: z.int().nonnegative().max(2_147_483_647),
  commits: z.array(z.strictObject({ ...RunCommitSchema.shape, message: z.string().max(1_000) })).max(RUN_COMMITS_MAX),
  /** Only with extended capture. It never holds a file that usually holds secrets. */
  patch: z.string().min(1).max(PATCH_MAX_LENGTH).refine(isPlainText, 'Not text.').optional(),
  patchTruncated: z.boolean(),
})
export type ReportChangesInput = z.infer<typeof ReportChangesInputSchema>

/** The parts of a patch, one for each file. In its content no line starts like this, because each has a sign first. */
const patchFiles = (patch: string) => patch.split(/^(?=diff --git )/m).filter(Boolean)

/** The patch without the files that usually hold secrets. Their names are looked for in what comes before the content. */
export function withoutSecretFiles(patch: string): string {
  const namesSecret = (part: string) =>
    part
      .split(/^@@ |^GIT binary patch/m)[0]!
      .split(/[\s"]+/)
      .some(looksSecret)
  return patchFiles(patch)
    .filter((part) => !namesSecret(part))
    .join('')
}

/** The files of a patch that fit, each as a whole. */
export function cutPatch(patch: string, max = PATCH_MAX_LENGTH): { patch: string; truncated: boolean } {
  if (patch.length <= max) return { patch, truncated: false }
  let kept = ''
  for (const part of patchFiles(patch)) if (kept.length + part.length <= max) kept += part
  return { patch: kept, truncated: true }
}
