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
import { ENDED } from './session.js'
import type { HarnessWindow } from './window.js'

const ACTIVE_KEY = 'adlc.activeRun'
/** The id of the window that has it. */
export const WINDOW_KEY = 'adlc.window'
/** The runs whose files are still in the folder. */
const FOLDERS_KEY = 'adlc.runFolders'
/** How long the rest of a run that ended meanwhile may take. */
const REST_MS = 30_000

const StoredRunSchema = z.object({
  projectKey: z.string().regex(PROJECT_KEY_PATTERN),
  runId: z.uuid(),
  name: z.string(),
})
const LinkSchema = StoredRunSchema.pick({ projectKey: true, runId: true })
const FoldersSchema = z.array(z.uuid())

export interface RunRequest extends ActiveRunInfo {
  /** The title of the story. */
  title: string | null
  workflow: string
  /** What works on it, for the person. */
  harnesses: string
}

export interface ManagerUi extends RunUi {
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
}

/** A run, as `GET /me/runs` gives it. */
type FoundRun = MyRunList['runs'][number]

/** Why something about a run cannot be done here. Its message is for the person. */
class NotHere extends Error {}

const reasonOf = (error: unknown) =>
  error instanceof PlatformError || error instanceof NotHere ? error.message : 'Something went wrong. Try again.'

/** Without brackets: a notice of VS Code makes a link of `[text](command:…)`, and anybody can name a workflow. */
const nameOf = (name: string) => name.replace(/[[\]]/g, '')

function harnessesOf({ specSnapshot, harness }: Run): string {
  const ids = specSnapshot.nodes.flatMap((node) => (node.kind === 'agent' ? [node.data.harness ?? harness] : []))
  const labels = [...new Set(ids.length > 0 ? ids : [harness])].flatMap((id) => (id ? [labelOf(id)] : []))
  return labels.join(' and ')
}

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
      if (run.status !== 'requested' && run.status !== 'queued') {
        throw new NotHere('This run does not wait for VS Code any more. Start a new one.')
      }
      const story = await this.storyOf(link)
      this.asked.add(run.id)
      const found = { run, projectKey: link.projectKey, story }
      if (await this.deps.ui.askToStart(this.requestOf(found), true)) await this.claim(run, found)
    })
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
    return (
      runs.find(
        ({ run }) =>
          (run.status === 'requested' || run.status === 'queued') &&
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
    }
  }

  private async claim(
    { id }: Run,
    { projectKey, story }: Pick<FoundRun, 'projectKey' | 'story'>,
    name?: string,
  ): Promise<void> {
    // Again: a question can stay open for long.
    this.signedIn()
    this.checkFree()
    const { window, call } = this.deps
    await window.beat()
    const run = await call((client) => client.claimRun(projectKey, id, window.id))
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
    if (run.session.isEnded) void this.deps.memento.update(ACTIVE_KEY, undefined)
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
