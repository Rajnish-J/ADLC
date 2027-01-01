// The runs of this window: it finds the ones that wait for it, asks the person, claims them and works on them, one at a
// time. A run that was started elsewhere never begins here without a yes. Knows nothing about VS Code.
import { PROJECT_KEY_PATTERN, type MyRunList, type PlatformEvent, type Run, type StartRunInput } from '@adlc/contracts'
import { z } from 'zod'
import { PlatformError } from '../platform/client.js'
import type { ConnectionState } from '../platform/connection.js'
import { ActiveRun, type ActiveRunDeps, type ActiveRunInfo, type RunUi } from './activeRun.js'
import { labelOf } from './harnesses.js'
import { gitFolder } from './changes.js'
import { runFolder } from './material.js'
import { Recorder } from './recorder.js'
import {
  deleteFolder,
  findSaved,
  forgetOld,
  isRestored,
  MadeFolderSchema,
  oldFolders,
  restoreStep,
  useRestored,
  type OldFolder,
  type StepRef,
} from './restore.js'
import { ENDED } from './session.js'
import { notFollowed } from './stepSettings.js'
import type { HarnessWindow } from './window.js'

const ACTIVE_KEY = 'adlc.activeRun'
/** The id of the window that has it. */
export const WINDOW_KEY = 'adlc.window'
/** The runs whose files are still in the folder. */
const FOLDERS_KEY = 'adlc.runFolders'
/** The folders that were made here to go back to a step. */
const MADE_KEY = 'adlc.restoredFolders'
/** How long the rest of a run that ended meanwhile may take. */
const REST_MS = 30_000

const StoredRunSchema = z.object({
  projectKey: z.string().regex(PROJECT_KEY_PATTERN),
  runId: z.uuid(),
  name: z.string(),
})
const LinkSchema = StoredRunSchema.pick({ projectKey: true, runId: true })
const RestoreLinkSchema = LinkSchema.extend({ stepId: z.string().min(1).max(200) })
const FoldersSchema = z.array(z.uuid())
const MadeFoldersSchema = z.array(MadeFolderSchema)

export interface RunRequest extends ActiveRunInfo {
  /** The title of the story. */
  title: string | null
  workflow: string
  /** What works on it, for the person. */
  harnesses: string
  /** What the workflow wants and its coding agents do not follow. */
  notFollowed: string[]
}

/** What the person is asked before the files of a step go into a new folder. */
export interface RestoreRequest {
  /** The story, or the workflow of a run without one. */
  name: string
  step: string
  /** The new folder. */
  path: string
  hasSubmodules: boolean
  /** A new run waits to start there. */
  isRetry: boolean
}

export interface ManagerUi extends RunUi {
  askToRestore(request: RestoreRequest): Promise<boolean>
  /** Undefined when the person did not say. */
  askToDelete(folder: Pick<OldFolder, 'hasChanges'> & { path: string }): Promise<boolean | undefined>
  /** Opens a folder in a new window. */
  openFolder(path: string): Promise<void>
  /** @param isUrgent The person came here for this run, so nothing else matters now. */
  askToStart(request: RunRequest, isUrgent: boolean): Promise<boolean>
}

export interface ManagerDeps extends Omit<ActiveRunDeps, 'clientId' | 'ui' | 'folder' | 'git' | 'wiring'> {
  window: HarnessWindow
  ui: ManagerUi
  /** Null without a trusted folder on this computer. */
  place: () => Pick<ActiveRunDeps, 'folder' | 'git' | 'wiring'> | null
  isFocused: () => boolean
  state: () => ConnectionState
  memento: { get(key: string): unknown; update(key: string, value: unknown): PromiseLike<void> }
  /** Called when this window begins to work on a run, or goes on with one after a restart. */
  onRunStarted?: (run: ActiveRunInfo) => void
  /** Called when a run is over and this window is done with it. */
  onRunEnded?: () => void
}

/** A run, as `GET /me/runs` gives it. */
type FoundRun = MyRunList['runs'][number]

/** Why something about a run cannot be done here. Its message is for the person. */
export class NotHere extends Error {}

export const reasonOf = (error: unknown) =>
  error instanceof PlatformError || error instanceof NotHere ? error.message : 'Something went wrong. Try again.'

/** Without brackets: a notice of VS Code makes a link of `[text](command:…)`, and anybody can name a workflow. */
const nameOf = (name: string) => name.replace(/[[\]]/g, '')

function harnessesOf({ specSnapshot, harness }: Run): string {
  const ids = specSnapshot.nodes.flatMap((node) => (node.kind === 'agent' ? [node.data.harness ?? harness] : []))
  const labels = [...new Set(ids.length > 0 ? ids : [harness])].flatMap((id) => (id ? [labelOf(id)] : []))
  return labels.join(' and ')
}

/** The step of an earlier run that a run starts at. Null for one that starts at the beginning. */
const startOf = ({ parentRunId, fromStepId }: Run): StepRef | null =>
  parentRunId !== null && fromStepId !== null ? { runId: parentRunId, stepId: fromStepId } : null

export class RunManager {
  private active: ActiveRun | null = null
  /** The runs the person was asked about. */
  private readonly asked = new Set<string>()
  /** One thing after the other. */
  private last: Promise<unknown> = Promise.resolve()
  private isLookQueued = false
  private isResumed = false
  private isDisposed = false

  constructor(private readonly deps: ManagerDeps) {}

  get activeRun(): ActiveRunInfo | null {
    return this.active?.info ?? null
  }

  /** The step that is worked on now. */
  get activeStep(): string | null {
    return this.active?.session.stepId ?? null
  }

  /** Whether the person paused the recording of the run. */
  get isPaused(): boolean {
    return this.active?.isPaused ?? false
  }

  /** Lets the coding agent of ADLC go on after it stopped. */
  async goOn(): Promise<void> {
    if (!(await this.active?.goOn())) this.deps.ui.inform('The coding agent of ADLC has no step to go on with here.')
  }

  /** Pauses the recording of the run, or goes on with it. */
  async toggleRecording(): Promise<void> {
    if (!this.active) return this.deps.ui.inform('No run is going on in this window, so nothing is recorded.')
    await this.active.toggleRecording()
  }

  /** Call it before the tests of the run start. */
  async beforeTests(): Promise<void> {
    await this.active?.beforeTests()
  }

  /** Call it whenever the connection changes. */
  update(state: ConnectionState): void {
    const { window } = this.deps
    if (state.status === 'connected') {
      if (this.active && this.active.userId !== state.me.user.id) void this.active.close()
      window.start()
      void this.look()
    } else if (state.status === 'signedOut') {
      void window.close()
      void this.active?.close()
    }
  }

  onEvent(event: PlatformEvent): void {
    if (event.type === 'ready') {
      this.active?.connected()
      void this.active?.session.refresh()
      void this.look()
    } else if (event.type === 'run.changed' || event.type === 'step.changed') {
      if (event.runId === this.active?.info.runId) void this.active.session.refresh()
      else if (event.type === 'run.changed') void this.look()
    }
  }

  /** Looks for runs that wait for this window. */
  async look(): Promise<void> {
    if (this.isLookQueued) return
    this.isLookQueued = true
    try {
      const found = await this.inTurn(async () => {
        this.isLookQueued = false
        await this.resume()
        const request = await this.findRequest()
        if (request) this.asked.add(request.run.id)
        return request
      })
      // The question can stay open for long, so nothing waits for its answer.
      if (!found) return
      void this.ask(found)
      // Another one may wait too.
      void this.look()
    } catch {
      // Nobody asked for this, and the status bar shows that the platform is away.
    }
  }

  private async ask(found: FoundRun): Promise<void> {
    if (!(await this.deps.ui.askToStart(this.requestOf(found), false))) return
    await this.tell(async () => {
      // Its link was used meanwhile.
      if (this.active?.info.runId !== found.run.id) await this.claim(found.run, found)
    })
  }

  /** Opens a run from a link. Anybody can make one, so it is checked and the person is asked. */
  async openLink(projectKey: string | null, runId: string | null): Promise<void> {
    const link = LinkSchema.safeParse({ projectKey, runId }).data
    if (!link) return this.deps.ui.warn('This link does not lead to a run.')
    await this.tell(async () => {
      if (this.active?.info.runId === link.runId) throw new NotHere(`${this.active.info.name} runs here already.`)
      const user = this.signedIn()
      const { run } = await this.deps.call((client) => client.run(link.projectKey, link.runId))
      if (run.userId !== user) throw new NotHere('This run was started by someone else.')
      if (run.purpose === 'benchmark') {
        throw new NotHere('This run is a try of a benchmark. It starts by itself, in the folder of the try.')
      }
      if (run.status !== 'requested' && run.status !== 'queued') {
        throw new NotHere('This run does not wait for VS Code any more. Start a new one.')
      }
      const from = startOf(run)
      const { folder } = this.checkFree()
      // It starts in the window that opens then.
      if (from && !(await isRestored(folder, from, run.id))) return this.restore(link.projectKey, from, true)
      const story = await this.storyOf(link)
      this.asked.add(run.id)
      const found = { run, projectKey: link.projectKey, story }
      if (await this.deps.ui.askToStart(this.requestOf(found), true)) await this.claim(run, found)
    })
  }

  /** Puts the files of a step into a new folder, from a link. The person is asked first. */
  async openRestoreLink(projectKey: string | null, runId: string | null, stepId: string | null): Promise<void> {
    const link = RestoreLinkSchema.safeParse({ projectKey, runId, stepId }).data
    if (!link) return this.deps.ui.warn('This link does not lead to a step of a run.')
    await this.tell(() => this.restore(link.projectKey, link, false))
  }

  private async restore(projectKey: string, step: StepRef, isRetry: boolean): Promise<void> {
    this.signedIn()
    const { ui, call, memento } = this.deps
    const git = this.deps.place()?.git
    if (!git) throw new NotHere('Open the folder where the run worked, and use the link again.')
    // The platform says whether this person may see the run.
    const { run, steps } = await call((client) => client.run(projectKey, step.runId))
    const saved = await findSaved(git, step)
    if (!saved) {
      throw new NotHere(
        'The files of this step are not here. They are only on the computer where the run worked, in its repository, ' +
          'and for 30 days. Open that folder and use the link again, or start a new run from the beginning.',
      )
    }
    const story = await this.storyOf(step)
    const request: RestoreRequest = {
      name: nameOf(story?.key ?? run.workflowName),
      step: steps.find(({ stepId }) => stepId === step.stepId)?.label ?? step.stepId,
      path: saved.path,
      hasSubmodules: saved.hasSubmodules,
      isRetry,
    }
    if (!(await ui.askToRestore(request))) return
    const done = await restoreStep(git, { runId: step.runId, stepId: step.stepId }, saved)
    if (!done) throw new NotHere(`Git could not make the folder ${saved.path}. Nothing was changed.`)
    await memento.update(MADE_KEY, [...this.madeFolders(), done.made])
    await ui.openFolder(done.open)
  }

  private madeFolders() {
    return MadeFoldersSchema.safeParse(this.deps.memento.get(MADE_KEY)).data ?? []
  }

  /** What was kept to go back to a step is not needed for ever. A folder is only deleted after a yes. */
  private async cleanUp({ git }: Pick<ActiveRunDeps, 'git'>): Promise<void> {
    await forgetOld(git)
    const made = this.madeFolders()
    if (made.length === 0) return
    const { old, recent } = await oldFolders(git, made)
    const { ui, memento } = this.deps
    await memento.update(MADE_KEY, [...recent, ...old.map((folder) => folder.made)])
    for (const { made: folder, hasChanges } of old) {
      const answer = await ui.askToDelete({ path: folder.path, hasChanges })
      if (answer === undefined) continue
      if (answer && !(await deleteFolder(git, folder))) {
        ui.warn(`${folder.path} could not be deleted. Is it still open in another window?`)
        continue
      }
      // The list can have a new one by now.
      const left = this.madeFolders().filter(({ path }) => path !== folder.path)
      await memento.update(MADE_KEY, left)
    }
  }

  /** Starts a run in this window. */
  async start(projectKey: string, input: Omit<StartRunInput, 'clientId'>, name: string): Promise<boolean> {
    return this.tell(async () => {
      this.signedIn()
      this.checkFree()
      const { window, call } = this.deps
      // The platform starts a run only for a window it heard from.
      await window.beat()
      const run = await call((client) => client.startRun(projectKey, { ...input, clientId: window.id }))
      this.asked.add(run.id)
      await this.claim(run, { projectKey, story: null }, name)
    })
  }

  /** The run that is at work here, after one from before a restart was taken up again. */
  async resumed(): Promise<ActiveRunInfo | null> {
    await this.inTurn(() => this.resume())
    return this.activeRun
  }

  /**
   * Works on a try of a benchmark. The person said yes to all of them before, so nobody is asked.
   * @param find Gives the run, or asks for it, once this window can take one.
   */
  take(projectKey: string, find: (clientId: string) => Promise<Run>): Promise<void> {
    return this.inTurn(async () => {
      this.signedIn()
      this.checkFree()
      const { window, memento } = this.deps
      // Also a window that closes in the next moment has to know later that the run is its own.
      await memento.update(WINDOW_KEY, window.id)
      await window.beat()
      await this.claim(await find(window.id), { projectKey, story: null })
    })
  }

  /** Lets go of the run of this window at once, for one that nobody wants any more. */
  async leave(): Promise<void> {
    await this.active?.close()
  }

  /** Puts the folder back as it was. The run is taken up again by the next start of VS Code. */
  async dispose(): Promise<void> {
    this.isDisposed = true
    await Promise.all([this.active?.close(), this.deps.window.close()])
  }

  /** Does it and says what went wrong. True when nothing did. */
  private async tell(work: () => Promise<void>): Promise<boolean> {
    try {
      await this.inTurn(work)
      return true
    } catch (error) {
      this.deps.ui.warn(reasonOf(error))
      return false
    }
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.last.then(work)
    this.last = turn.catch(() => {})
    return turn
  }

  private signedIn(): string {
    const state = this.deps.state()
    if (state.status !== 'connected') throw new NotHere('Sign in to ADLC first.')
    return state.me.user.id
  }

  private checkFree() {
    const place = this.deps.place()
    if (!place) throw new NotHere('Open a folder you trust to work on a run.')
    if (this.active) throw new NotHere(`${this.active.info.name} is still running here. One run at a time.`)
    return place
  }

  private async findRequest(): Promise<FoundRun | null> {
    const state = this.deps.state()
    if (state.status !== 'connected' || this.active || this.isDisposed || !this.deps.place()) return null
    const { runs } = await this.deps.call((client) => client.myRuns())
    const { folder } = this.checkFree()
    const candidates = await Promise.all(
      runs.map(async (found) => {
        const from = startOf(found.run)
        // One that tries again needs the files of its step. Its link makes a folder with them.
        return { ...found, isPossible: !from || (await isRestored(folder, from, found.run.id)) }
      }),
    )
    return (
      candidates.find(
        ({ run, isPossible }) =>
          isPossible &&
          (run.status === 'requested' || run.status === 'queued') &&
          // The benchmark takes its own.
          run.purpose === 'work' &&
          run.driver === 'orchestrator' &&
          run.userId === state.me.user.id &&
          // One for no window in particular is asked about where the person is.
          (run.clientId === this.deps.window.id || (run.clientId === null && this.deps.isFocused())) &&
          !this.asked.has(run.id),
      ) ?? null
    )
  }

  /** The story of a run, for the question. A run does not say it itself. */
  private async storyOf({ runId }: { runId: string }) {
    const { runs } = await this.deps.call((client) => client.myRuns())
    return runs.find(({ run }) => run.id === runId)?.story ?? null
  }

  private requestOf({ run, projectKey, story }: FoundRun): RunRequest {
    return {
      projectKey,
      runId: run.id,
      name: nameOf(story?.key ?? run.workflowName),
      title: story?.title ?? null,
      workflow: run.workflowName,
      harnesses: harnessesOf(run),
      notFollowed: notFollowed(run.specSnapshot, run.harness),
    }
  }

  private async claim(
    requested: Run,
    { projectKey, story }: Pick<FoundRun, 'projectKey' | 'story'>,
    name?: string,
  ): Promise<void> {
    const { id } = requested
    // Again: a question can stay open for long.
    this.signedIn()
    const { folder } = this.checkFree()
    const { window, call } = this.deps
    await window.beat()
    const from = startOf(requested)
    if (from && !(await isRestored(folder, from, id))) {
      throw new NotHere('This folder does not have the files of the step any more. Use the link of the run again.')
    }
    const run = await call((client) => client.claimRun(projectKey, id, window.id, from !== null))
    if (from) await useRestored(folder, id)
    await this.begin(run, { projectKey, runId: id, name: nameOf(name ?? story?.key ?? run.workflowName) }, false)
  }

  private async begin(run: Run, info: ActiveRunInfo, isResumed: boolean): Promise<void> {
    const place = this.checkFree()
    const { memento } = this.deps
    await memento.update(WINDOW_KEY, this.deps.window.id)
    await memento.update(ACTIVE_KEY, info)
    const active: ActiveRun = new ActiveRun(
      info,
      this.signedIn(),
      run,
      { ...this.deps, ...place, clientId: this.deps.window.id },
      () => this.forget(active),
      isResumed,
    )
    this.active = active
    this.deps.onRunStarted?.(info)
    if (!isResumed) await this.cleanFolders(info.runId, place)
    await active.start()
  }

  /** Goes on with the run this window had before a restart. */
  private async resume(): Promise<void> {
    const place = this.deps.place()
    if (this.isResumed || this.active || !place || this.deps.state().status !== 'connected') return
    // What a crash left in the settings leads nowhere now.
    await place.wiring.remove()
    const stored = StoredRunSchema.safeParse(this.deps.memento.get(ACTIVE_KEY)).data
    if (stored) {
      try {
        const { run } = await this.deps.call((client) => client.run(stored.projectKey, stored.runId))
        const isMine = run.clientId === this.deps.window.id && run.userId === this.signedIn()
        if (isMine && !ENDED.has(run.status)) await this.begin(run, stored, true)
        else {
          await this.deps.memento.update(ACTIVE_KEY, undefined)
          void this.sendRest(stored, place).catch(() => {})
        }
      } catch (error) {
        // Tried again when the platform is back.
        if (error instanceof PlatformError && error.failure !== 'unexpected') throw error
        await this.deps.memento.update(ACTIVE_KEY, undefined)
      }
    }
    this.isResumed = true
    void this.cleanUp(place).catch(() => {})
  }

  /** Sends what was recorded of a run that ended while this window was closed. */
  private async sendRest(
    { projectKey, runId }: ActiveRunInfo,
    { folder }: Pick<ActiveRunDeps, 'folder'>,
  ): Promise<void> {
    const { call, window, recorderTimes } = this.deps
    const times = recorderTimes ? { times: recorderTimes } : {}
    const recorder = new Recorder({ call, folder, projectKey, runId, clientId: window.id, ...times })
    await recorder.load()
    await recorder.close(REST_MS)
    await folder.remove(gitFolder(runId))
  }

  private forget(run: ActiveRun): void {
    if (this.active !== run) return
    this.active = null
    if (run.session.isEnded) {
      void this.deps.memento.update(ACTIVE_KEY, undefined)
      this.deps.onRunEnded?.()
    }
    // After signing in again the run goes on.
    else this.isResumed = false
    if (!this.isDisposed) void this.look()
  }

  /** Deletes the files of earlier runs. Those of the last one stay, because its harness may still read them. */
  private async cleanFolders(runId: string, { folder }: Pick<ActiveRunDeps, 'folder'>): Promise<void> {
    const { memento } = this.deps
    const known = FoldersSchema.safeParse(memento.get(FOLDERS_KEY)).data ?? []
    await memento.update(FOLDERS_KEY, [runId])
    for (const id of known) if (id !== runId) await folder.remove(runFolder(id)).catch(() => {})
  }
}
