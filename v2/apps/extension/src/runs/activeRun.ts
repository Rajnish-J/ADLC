// A run that goes on in this window, with everything that is there only for it: the doors of its harnesses, their
// settings and their step files. All of that is gone when the run is.
import {
  ADLC_HARNESS,
  TOOL_GROUPS,
  type CheckItem,
  type PendingApproval,
  type Run,
  type RunStatus,
} from '@adlc/contracts'
import { HookActivity } from '../mcp/hooks.js'
import type { Door, LoopbackServer } from '../mcp/server.js'
import { toolServer } from '../mcp/tools.js'
import { debugActions, type AgentDeps } from '../debug/agent.js'
import { environmentActions, EnvironmentGate, type RunEnvironment } from '../environment/agent.js'
import type { PlatformClient } from '../platform/client.js'
import { openingPrompt, stepFile } from './brief.js'
import type { ServersDeps } from '../agent/mcpTools.js'
import type { Computer } from '../agent/ownTools.js'
import type { AgentAccess } from '../agent/session.js'
import { StepFiles } from './checkpoints.js'
import { ChangeTracker } from './changes.js'
import { CodeContext } from './context.js'
import type { WorkFolder } from './folder.js'
import type { GitFiles } from './git.js'
import { harnessWith, type Harness } from './harnesses.js'
import { ignoreRunsFolder, Materials, type CallPlatform } from './material.js'
import { OwnAgent, type OwnAgentUi } from './ownAgent.js'
import { Recorder, type RecorderTimes } from './recorder.js'
import { refOf } from './restore.js'
import { explainToHarness, RunSession, type SessionHost, type SessionTimes } from './session.js'
import { SecurityChecks } from '../security/checks.js'
import { Guard } from '../security/guard.js'
import { WiringProblem, type WiredHarness, type Wiring } from './wiring.js'

export interface ActiveRunInfo {
  projectKey: string
  runId: string
  /** The story, or the workflow of a run without one. */
  name: string
}

/** What the person sees of the recording of a run. */
export interface Recording {
  /** The story, or the workflow of a run without one. */
  name: string
  isPaused: boolean
  /** Whether commands, their output and the content of changed files are recorded too. */
  isExtended: boolean
}

/** What the person sees of a run. */
export interface RunUi {
  /** Brings a harness to the front with its first message. */
  openHarness(harness: Harness, prompt: string): Promise<void>
  /** Gives the harnesses of VS Code itself the address of the run. Null takes it away. */
  setChatServer(door: Door | null): void
  offerReview(run: ActiveRunInfo, pending: PendingApproval): void
  /** True when the person wants the harness to go on. */
  offerContinue(run: ActiveRunInfo, harness: Harness): Promise<boolean>
  /** The coding agent of ADLC stopped in the middle of a step. True when the person wants it to go on. */
  offerAgain(why: string): Promise<boolean>
  /** True when the person wants the harness to work with step files. */
  offerFiles(run: ActiveRunInfo, harness: Harness): Promise<boolean>
  /** The run waits, because of these problems. True when the person wants to check again. */
  offerCheck(run: ActiveRunInfo, problems: CheckItem[]): Promise<boolean>
  showEnd(run: ActiveRunInfo, status: RunStatus): void
  /** Null when nothing is recorded any more. */
  showRecording(recording: Recording | null): void
  inform(message: string): void
  warn(message: string): void
}

export interface ActiveRunDeps {
  call: CallPlatform<PlatformClient>
  clientId: string
  folder: WorkFolder
  git: GitFiles
  wiring: Wiring
  server: LoopbackServer
  ui: RunUi
  /** Runs the tests of the project, for the run of this window. */
  runTests: AgentDeps['runTests']
  environment: RunEnvironment
  /** What the coding agent of ADLC needs to work here. */
  ownAgent: {
    access: AgentAccess
    servers: ServersDeps['local']
    computer: Omit<Computer, 'root'>
    ui: OwnAgentUi
  }
  version: string
  times?: Partial<SessionTimes>
  recorderTimes?: Partial<RecorderTimes>
  /** How often a run that waits for its environment looks whether it is ready. */
  environmentMs?: number
  /** How often the result files are looked at. */
  filePollMs?: number
}

/** How many changed files of one step are events of their own. The list of changes has all of them. */
const FILE_EVENTS_MAX = 500
/** How long a harness waits at most until the folder is known. */
const FOLDER_WAIT_MS = 10_000
/** How long the tests wait at most until what came before them is sent. */
const BEFORE_TESTS_MS = 3_000
/** VS Code waits only a few seconds when it closes. */
const LAST_SEND_MS = 1_500

const within = async <T>(work: Promise<T>, ms: number): Promise<T | undefined> => {
  let timer: NodeJS.Timeout | undefined
  const tooLong = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ms)))
  try {
    return await Promise.race([work, tooLong])
  } finally {
    clearTimeout(timer)
  }
}

const isWired = (id: string): id is WiredHarness => id === 'claude-code' || id === 'codex'

export class ActiveRun implements SessionHost {
  readonly session: RunSession
  private readonly doors = new Map<string, { door: Door; activity: HookActivity }>()
  private readonly files = new Map<string, StepFiles>()
  /** The harnesses that have the tools, but could not be told about them. */
  private readonly withoutTools = new Set<string>()
  private closing: Promise<void> | null = null
  /** There once it was its turn. */
  private own: OwnAgent | null = null
  private readonly materials: Materials
  private readonly recorder: Recorder
  private readonly changes: ChangeTracker
  private readonly security: SecurityChecks
  /** Where the folder is in its repository. */
  private place: Awaited<ReturnType<GitFiles['place']>> = null
  /** The code after the latest step, when that is known. */
  private treeHash: string | null = null
  /** Working out what changed, for the platform. */
  private reporting: Promise<void> = Promise.resolve()

  constructor(
    readonly info: ActiveRunInfo,
    readonly userId: string,
    run: Run,
    private readonly deps: ActiveRunDeps,
    private readonly onClosed: () => void,
    isResumed: boolean,
  ) {
    const { call, clientId, folder, git, times, recorderTimes, runTests, environment, environmentMs } = deps
    const { projectKey, runId } = info
    // Nobody attends a try of a benchmark, so nobody can fix something or agree to a command.
    const isAttended = run.purpose === 'work'
    const gate = new EnvironmentGate({
      environment,
      ask: isAttended ? (problems) => deps.ui.offerCheck(info, problems) : null,
      onAgain: () => void this.session.refresh(),
      ...(environmentMs === undefined ? {} : { everyMs: environmentMs }),
    })
    this.changes = new ChangeTracker(git, folder, runId)
    this.security = new SecurityChecks(run.projectId)
    this.recorder = new Recorder({
      call,
      folder,
      projectKey,
      runId,
      clientId,
      onChanged: () => this.showRecording(),
      ...(recorderTimes ? { times: recorderTimes } : {}),
    })
    this.materials = new Materials(call, folder, projectKey, runId)
    this.session = new RunSession({
      run,
      projectKey,
      clientId,
      firstHarness: run.harness ?? 'claude-code',
      isResumed,
      call,
      materials: this.materials,
      host: this,
      debug: debugActions({ call, runTests }, { projectKey, runId, stepId: () => this.session.stepId }),
      context: new CodeContext({
        call,
        folder,
        projectKey,
        run,
        clientId,
        git,
        changed: () => this.changes.paths(),
        record: (event) => this.recorder.add(event),
      }),
      ...(isAttended ? { environment: environmentActions(environment) } : {}),
      prepareEnvironment: () => gate.look(),
      treeHash: async () => this.treeHash ?? (await git.stateIn(folder)).treeHash,
      // Also while the recording is paused: the rules hold then too.
      checks: async (harness) => {
        const facts = await this.changes.facts()
        return facts && this.security.of(facts, this.seenOf(harness)?.seenActions)
      },
      onStepStarted: (stepId) => this.stepStarted(stepId),
      onStepEnded: (stepId) => this.stepEnded(stepId),
      activityOf: (harness) => this.seenOf(harness),
      onToolsChanged: (harness) => this.doors.get(harness)?.door.toolsChanged(),
      ...(times ? { times } : {}),
    })
  }

  async start(): Promise<void> {
    await this.recorder.load().catch(() => {})
    this.showRecording()
    void this.recorder.look()
    // The first step waits for it.
    void this.changes.start()
    this.place = await this.deps.git.place()
    await this.session.start()
  }

  get isPaused(): boolean {
    return this.recorder.isPaused
  }

  /** Pauses the recording, or goes on with it. */
  async toggleRecording(): Promise<void> {
    if (!this.recorder.isPaused) return this.recorder.pause()
    // What changed during the pause is not told as if it had just happened.
    await within(this.changes.look(null), FOLDER_WAIT_MS)
    await this.recorder.resume()
  }

  /** The platform is there again. */
  connected(): void {
    this.recorder.retry()
  }

  /** What changed and happened before the tests has to be there when they fail. */
  async beforeTests(): Promise<void> {
    await within(this.tellChanges(this.session.stepId), FOLDER_WAIT_MS)
    await this.recorder.flush(BEFORE_TESTS_MS)
  }

  /** Puts everything back as it was before the run. The run itself goes on, on the platform. */
  close(): Promise<void> {
    return (this.closing ??= this.takeDown())
  }

  async open(id: string): Promise<void> {
    const harness = harnessWith(id)
    const { ui } = this.deps
    if (!harness) return ui.warn(`${this.info.name} needs the harness ${id}, which ADLC does not know in VS Code.`)
    if (harness.connection === 'own') return this.ownAgent().start()
    try {
      const hasTools = harness.connection === 'mcp' && !this.withoutTools.has(id) && (await this.connect(harness))
      if (!hasTools) await this.startFiles(harness)
      if (this.closing) return
      const by = hasTools ? 'tools' : { file: stepFile(this.info.runId, id) }
      await ui.openHarness(harness, openingPrompt(this.info.name, this.info.runId, by))
    } catch {
      ui.warn(`${harness.label} could not be opened for ${this.info.name}.`)
    }
  }

  offerReview(pending: PendingApproval): void {
    this.deps.ui.offerReview(this.info, pending)
  }

  offerContinue(id: string): void {
    void this.offer(id, (harness) => this.deps.ui.offerContinue(this.info, harness))
  }

  offerFiles(id: string): void {
    void this.offer(id, async (harness) => {
      const isWanted = await this.deps.ui.offerFiles(this.info, harness)
      if (isWanted) this.withoutTools.add(id)
      return isWanted
    })
  }

  ended(status: RunStatus): void {
    this.deps.ui.showEnd(this.info, status)
    void this.reportChanges()
  }

  closed(): void {
    void this.close()
  }

  private showRecording(): void {
    if (this.closing) return
    const { isPaused, isExtended } = this.recorder
    this.deps.ui.showRecording({ name: this.info.name, isPaused, isExtended })
  }

  private async stepStarted(stepId: string): Promise<void> {
    let isLate = false
    const saving = this.changes.beginStep(stepId).then(async (isSaved) => {
      if (!isSaved) return
      // The harness may be at work already, so these may not be the files that the step began with.
      if (isLate) await this.deps.git.forget([refOf(this.info.runId, stepId)])
      else this.recorder.add({ type: 'files.saved', stepId })
    })
    await within(saving, FOLDER_WAIT_MS)
    isLate = true
  }

  private async stepEnded(stepId: string): Promise<string[]> {
    this.treeHash = null
    const found = await this.tellChanges(stepId)
    this.treeHash = found?.treeHash ?? null
    void this.reportChanges()
    return found && !this.recorder.isPaused ? found.sinceStep.map(({ path }) => path) : []
  }

  /** Records which files changed since the last look. */
  private async tellChanges(stepId: string | null) {
    const found = await this.changes.look(stepId)
    const files = found?.isNew.slice(0, FILE_EVENTS_MAX) ?? []
    this.recorder.add(
      ...files.map(({ path, status }) => ({
        type: 'file.changed' as const,
        path,
        change: status,
        ...(stepId ? { stepId } : {}),
      })),
    )
    return found
  }

  private reportChanges(): Promise<void> {
    return (this.reporting = this.reporting
      .then(async () => {
        if (this.recorder.isPaused) return
        const report = await this.changes.report(this.deps.clientId, await this.recorder.takesPatch())
        if (report) await this.recorder.report(report)
      })
      .catch(() => {}))
  }

  private async offer(id: string, ask: (harness: Harness) => Promise<boolean>): Promise<void> {
    const harness = harnessWith(id)
    if (!harness) return this.open(id)
    // The answer can come long after the question.
    if ((await ask(harness)) && !this.closing && !this.session.isEnded) await this.session.reopen(id)
  }

  /** What was seen of a harness. Only Claude Code and the agent of ADLC tell what they do. */
  private seenOf(harness: string): HookActivity | OwnAgent | undefined {
    if (harness === ADLC_HARNESS) return this.own ?? undefined
    return harness === 'claude-code' ? this.doors.get(harness)?.activity : undefined
  }

  /** Goes on with the coding agent of ADLC after it stopped. False when it is not its turn. */
  async goOn(): Promise<boolean> {
    if (this.closing || this.session.isEnded || this.session.harness !== ADLC_HARNESS) return false
    await this.session.reopen(ADLC_HARNESS)
    return true
  }

  private ownAgent(): OwnAgent {
    const { call, folder, ui, version, ownAgent } = this.deps
    const { access, servers, computer } = ownAgent
    return (this.own ??= new OwnAgent({
      session: this.session,
      access,
      servers: { call, local: servers },
      computer: { ...computer, root: folder.root },
      materials: this.materials,
      folder,
      projectKey: this.info.projectKey,
      name: this.info.name,
      version,
      prefix: () => this.place?.prefix ?? '',
      record: (seen) => this.recorder.add(seen),
      ui: ownAgent.ui,
      inform: (message) => ui.inform(message),
      onStopped: (why) => void this.offer(ADLC_HARNESS, () => ui.offerAgain(why)),
    }))
  }

  /** Gives a harness its door. False when it has to work with step files. */
  private async connect({ id, label, refreshesTools }: Harness): Promise<boolean> {
    const { server, wiring, ui, version, folder } = this.deps
    let opened = this.doors.get(id)
    if (!opened) {
      const activity = new HookActivity(
        folder.root,
        () => this.session.harnessStopped(id),
        (seen) => {
          const { stepId } = this.session
          this.recorder.add({ ...seen, ...(stepId ? { stepId } : {}) })
        },
        new Guard(() => this.session.rules),
        () => this.place,
      )
      const door = await server.open({
        // The older protocol has no way here to say that the list changed.
        mcpServer: ({ era }) => {
          const groups = refreshesTools && era === 'modern' ? this.session.toolGroupsFor(id) : TOOL_GROUPS
          return toolServer(this.session.toolsFor(id), version, explainToHarness, groups)
        },
        ...(id === 'claude-code' ? { onHook: (input: unknown) => activity.report(input) } : {}),
      })
      opened = { door, activity }
      this.doors.set(id, opened)
    }
    if (this.closing) {
      await opened.door.close()
      return false
    }
    if (!isWired(id)) {
      ui.setChatServer(opened.door)
      return true
    }
    try {
      await wiring.add(id, opened.door)
      return true
    } catch (error) {
      if (!(error instanceof WiringProblem)) throw error
      this.withoutTools.add(id)
      this.doors.delete(id)
      await opened.door.close()
      ui.inform(`${label} works with step files in this run. ${error.message}`)
      return false
    }
  }

  private async startFiles({ id, label }: Harness): Promise<void> {
    if (this.files.has(id) || this.closing) return
    const { folder, ui, filePollMs } = this.deps
    await ignoreRunsFolder(folder)
    // The harness may read it before the step is there.
    await folder.write(
      stepFile(this.info.runId, id),
      'Your step is being prepared. Wait a few seconds and read this file again.\n',
    )
    const files = new StepFiles(this.session, id, folder, () => this.offerContinue(id), filePollMs)
    this.files.set(id, files)
    void files
      .run()
      .catch(() => ui.warn(`The step files of ${label} could not be written.`))
      .finally(() => {
        files.dispose()
        if (this.files.get(id) === files) this.files.delete(id)
      })
  }

  private async takeDown(): Promise<void> {
    const { ui, wiring } = this.deps
    this.session.dispose()
    for (const files of this.files.values()) files.dispose()
    ui.setChatServer(null)
    ui.showRecording(null)
    // What it did last belongs into the recording.
    await within(this.own?.dispose() ?? Promise.resolve(), LAST_SEND_MS)
    await Promise.all([
      this.stopRecording(),
      wiring.remove(),
      ...[...this.doors.values()].map(({ door }) => door.close()),
    ])
    this.onClosed()
  }

  private async stopRecording(): Promise<void> {
    await within(this.reporting, LAST_SEND_MS)
    await this.recorder.close(LAST_SEND_MS)
    if (this.session.isEnded) await this.changes.dispose()
  }
}
