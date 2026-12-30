// What changed in the folder during a run, as git sees it. It needs nothing of a coding agent, so it is the same for all
// of them. Git writes to a folder of the run, and nothing in the repository changes.
import { CHANGED_FILES_MAX, type ChangedFile, type ReportChangesInput } from '@adlc/contracts'
import { z } from 'zod'
import type { WorkFolder } from './folder.js'
import type { GitFiles } from './git.js'
import { ignoreRunsFolder, runFolder } from './material.js'
import { refOf } from './restore.js'

const HashSchema = z.string().regex(/^[0-9a-f]{40,64}$/)
/** What the folder was like at some moments of the run. Each is the hash of all its files. */
const BaseSchema = z.object({
  commitSha: HashSchema.nullable(),
  /** At the start of the run. */
  start: HashSchema,
  /** At the start of each step. */
  steps: z.record(z.string(), HashSchema),
  /** When it was looked at last. */
  latest: HashSchema,
})
type Base = z.infer<typeof BaseSchema>

export interface StepChanges {
  /** What changed since the step began. */
  sinceStep: ChangedFile[]
  /** What changed since the last look. */
  isNew: ChangedFile[]
  /** Stands for every file as it is now. */
  treeHash: string
}

/** Where the hashes and the content of the files that changed are, until the run is over. */
export const gitFolder = (runId: string) => `${runFolder(runId)}/git`

export class ChangeTracker {
  private base: Base | null = null
  /** One after the other: they share an index. */
  private last: Promise<unknown> = Promise.resolve()
  private readonly baseFile: string

  constructor(
    private readonly git: GitFiles,
    private readonly folder: WorkFolder,
    private readonly runId: string,
  ) {
    this.baseFile = `${gitFolder(runId)}/base.json`
  }

  /** Keeps what the folder is like now, unless the run began earlier. */
  start(): Promise<void> {
    return this.inTurn(async () => void (await this.known()), undefined)
  }

  /**
   * Keeps what the folder is like when a step begins. A step that is given again began before.
   * True when its files were saved as well, so that they can be restored later.
   */
  beginStep(stepId: string): Promise<boolean> {
    return this.inTurn(async () => {
      const base = await this.known()
      if (!base || Object.hasOwn(base.steps, stepId)) return false
      const now = await this.now()
      if (!now) return false
      await this.keep({ ...base, latest: now, steps: { ...base.steps, [stepId]: now } })
      const state = { treeHash: now, message: `Files at the start of ${stepId} of the ADLC run ${this.runId}` }
      return this.git.save(await this.scratch(), refOf(this.runId, stepId), state)
    }, false)
  }

  /** What changed up to now. Null when git does not know. */
  look(stepId: string | null): Promise<StepChanges | null> {
    return this.inTurn(async () => {
      const base = await this.known()
      const now = base && (await this.now())
      if (!now) return null
      const [sinceStep, isNew] = await Promise.all([
        this.between((stepId !== null && base.steps[stepId]) || base.start, now),
        this.between(base.latest, now),
      ])
      if (!sinceStep || !isNew) return null
      await this.keep({ ...base, latest: now })
      return { sinceStep, isNew, treeHash: now }
    }, null)
  }

  /** The files that changed since the start of the run and are still there. Null when git does not know. */
  paths(): Promise<string[] | null> {
    return this.inTurn(async () => {
      const base = await this.known()
      const now = base && (await this.now())
      const files = now ? await this.between(base.start, now) : null
      return files && files.filter(({ status }) => status !== 'deleted').map(({ path }) => path)
    }, null)
  }

  /** Everything since the start of the run. Null when git does not know. */
  report(clientId: string, withPatch: boolean): Promise<ReportChangesInput | null> {
    return this.inTurn(async () => {
      const base = await this.known()
      const now = base && (await this.now())
      if (!now) return null
      const scratch = await this.scratch()
      const [files, patch, position, commits] = await Promise.all([
        this.between(base.start, now),
        withPatch ? this.git.patchBetween(scratch, base.start, now) : '',
        this.git.position(),
        this.git.commitsSince(base.commitSha),
      ])
      if (!files) return null
      const sum = (name: 'additions' | 'deletions') => files.reduce((total, file) => total + file[name], 0)
      return {
        clientId,
        branch: position.branch,
        baseSha: base.commitSha,
        headSha: position.commitSha,
        files: files.slice(0, CHANGED_FILES_MAX),
        filesTruncated: files.length > CHANGED_FILES_MAX,
        additions: sum('additions'),
        deletions: sum('deletions'),
        commits,
        ...(patch ? { patch } : {}),
        patchTruncated: patch === null,
      }
    }, null)
  }

  /** Deletes what was kept. */
  dispose(): Promise<void> {
    return this.inTurn(() => this.folder.remove(gitFolder(this.runId)), undefined)
  }

  /** The start of the run. After a restart it is in the file. */
  private async known(): Promise<Base | null> {
    if (this.base) return this.base
    const text = await this.folder.read(this.baseFile)
    const stored = BaseSchema.safeParse(text === null ? null : JSON.parse(text)).data
    if (stored) return (this.base = stored)
    const { commitSha, treeHash } = await this.git.state(await this.scratch())
    if (treeHash) await this.keep({ commitSha, start: treeHash, steps: {}, latest: treeHash })
    return this.base
  }

  private async keep(base: Base): Promise<void> {
    this.base = base
    await this.folder.write(this.baseFile, JSON.stringify(base))
  }

  private async now(): Promise<string | null> {
    return (await this.git.state(await this.scratch())).treeHash
  }

  private async between(from: string, to: string): Promise<ChangedFile[] | null> {
    return this.git.changesBetween(await this.scratch(), from, to)
  }

  private async scratch(): Promise<string> {
    await ignoreRunsFolder(this.folder)
    return this.folder.locate(gitFolder(this.runId))
  }

  /** The work on a run goes on without git. */
  private inTurn<T>(work: () => Promise<T>, otherwise: T): Promise<T> {
    const turn = this.last.then(work).catch(() => otherwise)
    this.last = turn
    return turn
  }
}
