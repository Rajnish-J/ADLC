// Evidence of a run: what a coding agent did, as the VS Code extension saw it. What is captured, who sees it and how long
// it is kept is decided in docs/adr/0011-evidence-of-a-run.md.
import { isPlainText, looksSecret, redactText } from '@adlc/core'
import { z } from 'zod'
import { FileChangeStatusSchema, RunClientIdSchema } from './runs.js'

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
const REDACTED = ['agentName', 'tool', 'path', 'command', 'name', 'url'] as const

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
