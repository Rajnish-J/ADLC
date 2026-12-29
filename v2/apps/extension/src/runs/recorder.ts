// The recording of a run: takes what was seen of a coding agent and sends it, without its secrets, to the platform
// (ADR 0011). A hook waits for nothing here. What was not sent yet is in a file of the run, so that neither a platform
// that is away nor a restart loses anything or changes the order.
import {
  cutMiddle,
  cutPatch,
  EvidenceItemSchema,
  evidenceSettingsOf,
  ReportChangesInputSchema,
  withoutSecretFiles,
  type EvidenceCapture,
  type EvidenceItem,
  type ReportChangesInput,
} from '@adlc/contracts'
import { looksSecret, redactText } from '@adlc/core'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { PlatformError, type PlatformClient } from '../platform/client.js'
import { readyToSend, secretValuesIn } from './evidence.js'
import type { WorkFolder } from './folder.js'
import { ignoreRunsFolder, runFolder, type CallPlatform } from './material.js'
import { allowed, batches, factsOf } from './sending.js'

type WithoutHead<Item> = Item extends unknown ? Omit<Item, 'id' | 'at'> : never
/** Something that was just seen. */
export type Seen = WithoutHead<EvidenceItem>

export interface RecorderTimes {
  /** How long events are collected before they are sent together. */
  sendMs: number
  /** The longest wait before a platform that is away is asked again. */
  retryMaxMs: number
  /** How long the setting of the project is taken as known. */
  settingMs: number
  /** How long the values of the .env files are taken as known. */
  secretsMs: number
}
export const RECORDER_TIMES: RecorderTimes = {
  sendMs: 2_000,
  retryMaxMs: 60_000,
  settingMs: 5 * 60_000,
  secretsMs: 10_000,
}

/** The platform cuts long content itself, and says so. This is only so that one item fits in a request. */
const CONTENT_MAX = 300_000
const PATH_MAX = 1_000
/** Above this only facts are kept for a platform that is away. */
export const OUTBOX_MAX_CHARS = 20_000_000
/** So much may be in the file although it was sent, before the file is written anew. */
const SENT_MAX_CHARS = 5_000_000

/** The run takes nothing more from this window. */
const IS_OVER = new Set(['evidence_deleted', 'run_ended', 'other_window', 'not_claimed', 'forbidden', 'not_found'])

const StateSchema = z.object({
  isPaused: z.boolean(),
  /** Once paused, the content of files is not sent for the rest of the run: it would show what changed meanwhile. */
  wasPaused: z.boolean(),
  /** The latest changes that were not sent yet. */
  changes: ReportChangesInputSchema.nullable().catch(null),
})

export interface RecorderDeps {
  call: CallPlatform<Pick<PlatformClient, 'projects' | 'sendEvidence' | 'reportChanges'>>
  folder: WorkFolder
  projectKey: string
  runId: string
  /** The id of this window. */
  clientId: string
  /** Something that the person sees has changed. */
  onChanged?: () => void
  times?: Partial<RecorderTimes>
}

export class Recorder {
  private readonly times: RecorderTimes
  private readonly outboxFile: string
  private readonly stateFile: string
  private state: z.infer<typeof StateSchema> = { isPaused: false, wasPaused: false, changes: null }
  /** As they came, with their secrets. Only here, never in a file. */
  private fresh: EvidenceItem[] = []
  /** Ready to be sent, in order. The same is in the file. */
  private outbox: EvidenceItem[] = []
  private outboxChars = 0
  /** What is still in the file, but was sent. */
  private sentChars = 0
  /** One change of the files after the other. */
  private last: Promise<unknown> = Promise.resolve()
  private sending: Promise<void> | null = null
  private timer: NodeJS.Timeout | undefined
  private failures = 0
  private isOver = false
  private isClosed = false
  private setting: { capture: EvidenceCapture; at: number } | null = null
  private secrets: { values: Set<string>; at: number } = { values: new Set(), at: -Infinity }

  constructor(private readonly deps: RecorderDeps) {
    this.times = { ...RECORDER_TIMES, ...deps.times }
    this.outboxFile = `${runFolder(deps.runId)}/outbox.jsonl`
    this.stateFile = `${runFolder(deps.runId)}/recording.json`
  }

  get isPaused(): boolean {
    return this.state.isPaused
  }

  /** Whether commands and output are recorded as well. False while that is not known. */
  get isExtended(): boolean {
    return this.setting?.capture === 'extended'
  }

  /** Whether something waits to be sent. */
  get hasRest(): boolean {
    return this.fresh.length > 0 || this.outbox.length > 0 || this.state.changes !== null
  }

  /** Takes up what an earlier window left. Call it first. */
  async load(): Promise<void> {
    const { folder } = this.deps
    const [state, lines] = await Promise.all([folder.read(this.stateFile), folder.read(this.outboxFile)])
    this.state = StateSchema.safeParse(jsonOf(state ?? '')).data ?? this.state
    // A crash can leave half a line.
    for (const line of lines?.split('\n') ?? []) {
      const { data } = EvidenceItemSchema.safeParse(jsonOf(line))
      if (data) this.push(data)
    }
    // What is added next must not continue half a line.
    if (lines && !lines.endsWith('\n')) await this.rewrite()
    if (this.hasRest) this.schedule()
  }

  /** Records what was seen just now. It returns at once. */
  add(...seen: Seen[]): void {
    if (this.state.isPaused) return
    this.record(...seen)
  }

  /** What the run changed so far. It replaces an earlier one that was not sent yet, and goes after all events. */
  async report(changes: ReportChangesInput): Promise<void> {
    if (this.state.isPaused || this.isOver) return
    const { patch, ...names } = changes
    const { files, commits } = names
    const values = await this.secretValues()
    const clean = (text: string) => redactText(text, values) || '***'
    const cut =
      patch === undefined || this.state.wasPaused ? null : cutPatch(redactText(withoutSecretFiles(patch), values) ?? '')
    const report = ReportChangesInputSchema.safeParse({
      ...names,
      branch: names.branch && clean(names.branch),
      files: files.map(({ path, oldPath, ...file }) => ({
        ...file,
        path: clean(path).slice(0, PATH_MAX),
        oldPath: oldPath && clean(oldPath),
      })),
      commits: commits.map((commit) => ({ ...commit, message: redactText(commit.message, values) ?? '***' })),
      ...(cut?.patch ? { patch: cut.patch } : {}),
      patchTruncated: names.patchTruncated || (cut?.truncated ?? false),
    }).data
    if (!report || this.state.isPaused) return
    await this.change({ changes: report })
    this.schedule()
  }

  /** Whether the content of changed files may be sent. */
  async takesPatch(): Promise<boolean> {
    return !this.state.wasPaused && (await this.capture().catch(() => 'basic')) === 'extended'
  }

  /** What was recorded before is still sent, and then nothing until it goes on. */
  async pause(): Promise<void> {
    if (this.state.isPaused) return
    this.record({ type: 'capture.paused' })
    await this.change({ isPaused: true, wasPaused: true })
  }

  async resume(): Promise<void> {
    if (!this.state.isPaused) return
    await this.change({ isPaused: false })
    this.record({ type: 'capture.resumed' })
  }

  /** The platform is there again, or the setting of the project may have changed. */
  retry(): void {
    this.failures = 0
    clearTimeout(this.timer)
    this.timer = undefined
    if (this.hasRest) void this.send()
  }

  /** Asks for the setting of the project, so that the person sees it from the start. */
  async look(): Promise<void> {
    await this.capture().catch(() => {})
  }

  /** Sends what is there now, but does not wait for longer than this. */
  async flush(maxMs: number): Promise<void> {
    let timer: NodeJS.Timeout | undefined
    const tooLong = new Promise<void>((resolve) => (timer = setTimeout(resolve, maxMs)))
    await Promise.race([this.store().then(() => this.send()), tooLong])
    clearTimeout(timer)
  }

  /** What could not be sent stays in the file, for the next start. */
  async close(maxMs: number): Promise<void> {
    if (!this.isClosed && this.hasRest) await this.flush(maxMs)
    this.isClosed = true
    clearTimeout(this.timer)
    await this.last
  }

  private record(...seen: Seen[]): void {
    if (this.isOver || this.isClosed || seen.length === 0) return
    const at = new Date().toISOString()
    for (const item of seen) this.fresh.push({ id: randomUUID(), at, ...item } as EvidenceItem)
    void this.store()
    this.schedule()
  }

  /** Takes the secrets out and puts it in the file. */
  private store(): Promise<void> {
    return this.inTurn(async () => {
      if (this.fresh.length === 0) return
      const values = await this.secretValues()
      const items = this.fresh.splice(0).flatMap((item) => this.toKeep(item, values))
      if (items.length === 0 || this.isOver) return
      await ignoreRunsFolder(this.deps.folder)
      const text = items.map((item) => `${JSON.stringify(item)}\n`).join('')
      // Without a file it is still sent, only not after a crash.
      await this.deps.folder.append(this.outboxFile, text).catch(() => {})
      for (const item of items) this.push(item)
    })
  }

  private toKeep(seen: EvidenceItem, values: readonly string[]): EvidenceItem[] {
    const [item] = readyToSend([seen], values)
    if (!item) return []
    if ('content' in item && item.content) item.content = cutMiddle(item.content, CONTENT_MAX).text
    const isFull = this.outboxChars > OUTBOX_MAX_CHARS
    const { data } = EvidenceItemSchema.safeParse(item)
    if (data && !isFull) return [...allowed([data], this.setting?.capture ?? 'extended')]
    // A name or a command that is no text: what is left without it still counts.
    const facts = EvidenceItemSchema.safeParse(factsOf(item)).data
    return facts ? [facts] : []
  }

  private push(item: EvidenceItem): void {
    this.outbox.push(item)
    this.outboxChars += JSON.stringify(item).length
  }

  /** Sends until nothing is left, or until it does not work. */
  private send(): Promise<void> {
    return (this.sending ??= this.sendAll().finally(() => {
      this.sending = null
      if (this.hasRest) this.schedule()
    }))
  }

  private async sendAll(): Promise<void> {
    try {
      while (!this.isOver && !this.isClosed) {
        const [batch] = batches(this.outbox)
        const { changes } = this.state
        if (batch) await this.sendBatch(batch)
        else if (changes) await this.sendChanges(changes)
        else break
        this.failures = 0
      }
    } catch (error) {
      if (error instanceof PlatformError && IS_OVER.has(error.code ?? '')) return this.end()
      this.failures++
    }
  }

  private async sendBatch(batch: EvidenceItem[]): Promise<void> {
    const { call, projectKey, runId, clientId } = this.deps
    const items = [...allowed(batch, await this.capture())]
    if (items.length > 0) {
      const isTaken = await this.offer(() =>
        call((client) => client.sendEvidence(projectKey, runId, { clientId, items })),
      )
      if (!isTaken) return
    }
    await this.inTurn(async () => {
      const chars = this.outbox.splice(0, batch.length).reduce((sum, item) => sum + JSON.stringify(item).length, 0)
      this.outboxChars -= chars
      this.sentChars += chars
      // What is sent twice after a crash counts once, so the file is not written after every batch.
      if (this.outbox.length === 0 || this.sentChars > SENT_MAX_CHARS) await this.rewrite()
    })
  }

  private async sendChanges(changes: ReportChangesInput): Promise<void> {
    const { call, projectKey, runId } = this.deps
    const { patch, ...names } = changes
    const report = patch !== undefined && (await this.capture()) === 'extended' ? changes : names
    const isTaken = await this.offer(() => call((client) => client.reportChanges(projectKey, runId, report)))
    // A newer one can have come meanwhile.
    if (isTaken && this.state.changes === changes) await this.change({ changes: null })
  }

  /** False when the project takes less than was known, and it has to be offered again. */
  private async offer(send: () => Promise<unknown>): Promise<boolean> {
    try {
      await send()
      return true
    } catch (error) {
      if (!(error instanceof PlatformError) || error.failure !== 'unexpected' || !error.code) throw error
      if (IS_OVER.has(error.code)) throw error
      if (error.code === 'capture_off' && this.setting?.capture === 'extended') {
        this.know('basic')
        return false
      }
      // It will never be taken, and must not hold up what comes after it.
      return true
    }
  }

  private async capture(): Promise<EvidenceCapture> {
    const { setting } = this
    if (setting && Date.now() - setting.at < this.times.settingMs) return setting.capture
    try {
      const { projects } = await this.deps.call((client) => client.projects())
      const found = projects.find(({ project }) => project.key === this.deps.projectKey)
      return this.know(evidenceSettingsOf(found?.project.settings ?? {}).evidenceCapture)
    } catch (error) {
      if (!setting) throw error
      return setting.capture
    }
  }

  private know(capture: EvidenceCapture): EvidenceCapture {
    const isNew = this.setting?.capture !== capture
    this.setting = { capture, at: Date.now() }
    if (isNew) this.deps.onChanged?.()
    return capture
  }

  /** A value that is no longer in a file can still be in use, so none is forgotten. */
  private async secretValues(): Promise<string[]> {
    const { secrets } = this
    // The agent may have changed such a file with one of these.
    const isTouched = this.fresh.some((item) => 'path' in item && item.path !== undefined && looksSecret(item.path))
    if (isTouched || Date.now() - secrets.at >= this.times.secretsMs) {
      for (const value of await secretValuesIn(this.deps.folder.root)) secrets.values.add(value)
      secrets.at = Date.now()
    }
    return [...secrets.values]
  }

  private async change(change: Partial<z.infer<typeof StateSchema>>): Promise<void> {
    const before = this.state
    this.state = { ...before, ...change }
    if (before.isPaused !== this.state.isPaused) this.deps.onChanged?.()
    await this.inTurn(async () => {
      await ignoreRunsFolder(this.deps.folder)
      await this.deps.folder.write(this.stateFile, JSON.stringify(this.state)).catch(() => {})
    })
  }

  private async rewrite(): Promise<void> {
    const { folder } = this.deps
    this.sentChars = 0
    const text = this.outbox.map((item) => `${JSON.stringify(item)}\n`).join('')
    // A file that cannot be written now is sent again at worst.
    await (text ? folder.write(this.outboxFile, text) : folder.remove(this.outboxFile)).catch(() => {})
  }

  private async end(): Promise<void> {
    this.isOver = true
    this.fresh = []
    await this.change({ changes: null })
    await this.inTurn(async () => {
      this.outbox = []
      this.outboxChars = 0
      await this.rewrite()
    })
  }

  private schedule(): void {
    if (this.timer || this.isOver || this.isClosed) return
    const { sendMs, retryMaxMs } = this.times
    const wait = Math.min(sendMs * 2 ** this.failures, Math.max(sendMs, retryMaxMs))
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.store().then(() => this.send())
    }, wait)
  }

  private inTurn(work: () => Promise<void>): Promise<void> {
    const turn = this.last.then(work)
    this.last = turn.catch(() => {})
    return turn.catch(() => {})
  }
}

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
