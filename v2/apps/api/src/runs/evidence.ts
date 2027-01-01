// Evidence of a run (ADR 0011): what the window that claimed a run saw its coding agent do. The gateway checks who sends
// it, takes out secrets a second time, refuses what the project did not switch on and cuts what is too long. The
// orchestrator puts it in order and stores it.
import {
  cutMiddle,
  cutPatch,
  type ArtifactKind,
  type EvidenceBatch,
  type EvidenceItem,
  type EvidenceReceipt,
  type EvidenceSettings,
  evidenceSettingsOf,
  isExtendedEvidence,
  redactEvidence,
  type ReportChangesInput,
  withoutSecretFiles,
} from '@adlc/contracts'
import { looksSecret, redactSecrets, redactText } from '@adlc/core'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import { HttpError } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { auditEntry, type Caller } from '../projects/service.js'
import { announceRun } from './announce.js'
import { findRun, ownRun, required, type RunDeps } from './service.js'

const GROUPED_MS = 1_000

/** Tells open clients that a run has new evidence, once in a while and not for every batch. */
export class EvidenceAnnouncer {
  private readonly waiting = new Map<string, NodeJS.Timeout>()

  constructor(
    private readonly bus: EventBus,
    private readonly everyMs = GROUPED_MS,
  ) {}

  added(project: { id: string; orgId: string; key: string }, runId: string): void {
    if (this.waiting.has(runId)) return
    const timer = setTimeout(() => {
      this.waiting.delete(runId)
      announceRun(this.bus, project, runId, 'evidence_added', null)
    }, this.everyMs)
    // It must not keep the process alive.
    timer.unref()
    this.waiting.set(runId, timer)
  }

  stop(): void {
    for (const timer of this.waiting.values()) clearTimeout(timer)
    this.waiting.clear()
  }
}

const KINDS: Partial<Record<EvidenceItem['type'], ArtifactKind>> = {
  'command.finished': 'output',
  'test.finished': 'output',
  'log.captured': 'log',
  'browser.console': 'console',
}

/** What the event says in a few words. Everyone who sees the project reads it, so content never goes here. */
function summaryOf(item: EvidenceItem): string | null {
  if (item.type === 'command.finished') return item.command ?? null
  if (item.type === 'test.finished') return item.name
  if (item.type === 'usage') return item.model
  if (item.type === 'browser.request') return `${item.method} ${item.url}`
  return null
}

const FACTS = [
  'durationMs',
  'exitCode',
  'result',
  'level',
  'change',
  'status',
  'purpose',
  'packageId',
  'pieces',
  'tokens',
  'changed',
  'folder',
  'reason',
  'model',
  'tokensIn',
  'tokensOut',
] as const

/** An item as the orchestrator stores it, without secrets. */
export function toStoredEvent(sent: EvidenceItem) {
  const item = redactEvidence(sent)
  const { id, at, type, stepId = null, agentName = null } = item
  const facts: Record<string, unknown> = {}
  for (const name of FACTS) {
    const value = (item as Partial<Record<typeof name, unknown>>)[name]
    if (value !== undefined) facts[name] = value
  }
  const kind = KINDS[type]
  const content = 'content' in item && item.content !== undefined ? cutMiddle(item.content) : null
  const withheld = 'contentWithheld' in item && item.contentWithheld === true
  if (kind && withheld) facts.content = { status: 'withheld', artifactId: null, kind, truncated: false }
  return {
    id,
    at,
    type,
    stepId,
    agentName,
    tool: 'tool' in item ? (item.tool ?? null) : null,
    path: 'path' in item ? (item.path ?? null) : null,
    summary: summaryOf(item),
    data: facts,
    content: kind && content && !withheld ? { kind, ...content } : null,
  }
}

/** Refuses the batch when the project did not switch on what is in it. */
export function assertCaptured({ evidenceCapture }: EvidenceSettings, items: readonly EvidenceItem[]): void {
  if (evidenceCapture === 'extended') return
  const extended = items.filter(isExtendedEvidence)
  if (extended.length === 0) return
  throw new HttpError(
    409,
    'capture_off',
    'This project does not capture command lines, output, logs or what the browser reports. Send the facts only.',
    { items: extended.map(({ id }) => id) },
  )
}

export async function addEvidence(
  deps: RunDeps,
  announcer: EvidenceAnnouncer,
  caller: Caller,
  key: string,
  runId: string,
  { clientId, items }: EvidenceBatch,
): Promise<EvidenceReceipt> {
  const { access, run } = await ownRun(deps.db, caller.me, key, runId)
  const settings = evidenceSettingsOf(access.project.settings)
  assertCaptured(settings, items)
  const body = { clientId, keepDays: settings.evidenceDays, events: items.map(toStoredEvent) }
  const receipt = await required(deps).addEvidence(caller.me.user.id, run.id, body)
  if (receipt.added > 0) announcer.added(access.project, run.id)
  return receipt
}

/** A report as the orchestrator stores it, without secrets. */
export function toStoredChanges({ clientId, patch, ...report }: ReportChangesInput) {
  const clean = patch === undefined ? null : redactText(withoutSecretFiles(patch))
  const cut = clean ? cutPatch(clean) : null
  return {
    ...report,
    clientId,
    files: report.files.map((file) => ({
      ...file,
      path: redactSecrets(file.path) || '***',
      oldPath: file.oldPath === null ? null : redactSecrets(file.oldPath),
      excluded: file.excluded || [file.path, file.oldPath ?? ''].some(looksSecret),
    })),
    commits: report.commits.map((commit) => ({ ...commit, message: redactSecrets(commit.message) })),
    patch: cut?.patch || null,
    patchTruncated: report.patchTruncated || (cut?.truncated ?? false),
  }
}

/** Takes what a run changed, in place of what was reported before. */
export async function saveChanges(
  deps: RunDeps,
  announcer: EvidenceAnnouncer,
  caller: Caller,
  key: string,
  runId: string,
  report: ReportChangesInput,
): Promise<void> {
  const { access, run } = await ownRun(deps.db, caller.me, key, runId)
  const { evidenceCapture, evidenceDays } = evidenceSettingsOf(access.project.settings)
  if (report.patch !== undefined && evidenceCapture !== 'extended') {
    throw new HttpError(
      409,
      'capture_off',
      'This project does not capture what is in the files. Send only their names.',
    )
  }
  await required(deps).saveChanges(caller.me.user.id, run.id, { ...toStoredChanges(report), keepDays: evidenceDays })
  announcer.added(access.project, run.id)
}

/** Deletes everything that was captured. The run stays, and takes no more evidence. */
export async function deleteEvidence(deps: RunDeps, caller: Caller, key: string, runId: string): Promise<void> {
  const access = await loadProjectAccess(deps.db, caller.me, key)
  const run = await findRun(deps.db, access, runId)
  assertCan(access.actor, 'evidence.delete')
  // Deleting it again changes nothing, so there is nothing to record.
  if (!(await required(deps).deleteEvidence(caller.me.user.id, run.id))) return
  const target = { action: 'run.evidence_deleted', targetType: 'run', targetId: run.id }
  await recordAudit(deps.db, auditEntry(caller, access.project, { ...target, before: null, after: {} }))
  announceRun(deps.bus, access.project, run.id, 'evidence_deleted', caller.me.user.id)
}
