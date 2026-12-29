// A run that goes on in this window, with everything that is there only for it: the doors of its harnesses, their
// settings and their step files. All of that is gone when the run is.
import { TOOL_GROUPS, type PendingApproval, type Run, type RunStatus } from '@adlc/contracts'
import { HookActivity } from '../mcp/hooks.js'
import type { Door, LoopbackServer } from '../mcp/server.js'
import { toolServer } from '../mcp/tools.js'
import { debugActions, type AgentDeps } from '../debug/agent.js'
import type { PlatformClient } from '../platform/client.js'
import { openingPrompt, stepFile } from './brief.js'
import { StepFiles } from './checkpoints.js'
import type { WorkFolder } from './folder.js'
import type { GitFiles } from './git.js'
import { harnessWith, type Harness } from './harnesses.js'
import { ignoreRunsFolder, Materials, type CallPlatform } from './material.js'
import { explainToHarness, RunSession, type SessionHost, type SessionTimes } from './session.js'
import { WiringProblem, type WiredHarness, type Wiring } from './wiring.js'

export interface ActiveRunInfo {
  projectKey: string
  runId: string
  /** The story, or the workflow of a run without one. */
  name: string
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
  /** True when the person wants the harness to work with step files. */
  offerFiles(run: ActiveRunInfo, harness: Harness): Promise<boolean>
  showEnd(run: ActiveRunInfo, status: RunStatus): void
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
  version: string
  times?: Partial<SessionTimes>
  /** How often the result files are looked at. */
  filePollMs?: number
}

const isWired = (id: string): id is WiredHarness => id === 'claude-code' || id === 'codex'

export class ActiveRun implements SessionHost {
  readonly session: RunSession
  private readonly doors = new Map<string, { door: Door; activity: HookActivity }>()
  private readonly files = new Map<string, StepFiles>()
  /** The harnesses that have the tools, but could not be told about them. */
  private readonly withoutTools = new Set<string>()
  private closing: Promise<void> | null = null

  constructor(
    readonly info: ActiveRunInfo,
    readonly userId: string,
    run: Run,
    private readonly deps: ActiveRunDeps,
    private readonly onClosed: () => void,
    isResumed: boolean,
  ) {
    const { call, clientId, folder, git, times, runTests } = deps
    const { projectKey, runId } = info
    this.session = new RunSession({
      run,
      projectKey,
      clientId,
      firstHarness: run.harness ?? 'claude-code',
      isResumed,
      call,
      materials: new Materials(call, folder, projectKey, runId),
      host: this,
      debug: debugActions({ call, runTests }, { projectKey, runId, stepId: () => this.session.stepId }),
      treeHash: async () => (await git.stateIn(folder)).treeHash,
      activityOf: (harness) => (harness === 'claude-code' ? this.doors.get(harness)?.activity : undefined),
      onToolsChanged: (harness) => this.doors.get(harness)?.door.toolsChanged(),
      ...(times ? { times } : {}),
    })
  }

  /** Puts everything back as it was before the run. The run itself goes on, on the platform. */
  close(): Promise<void> {
    return (this.closing ??= this.takeDown())
  }

  async open(id: string): Promise<void> {
    const harness = harnessWith(id)
    const { ui } = this.deps
    if (!harness) return ui.warn(`${this.info.name} needs the harness ${id}, which ADLC does not know in VS Code.`)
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
  }

  closed(): void {
    void this.close()
  }

  private async offer(id: string, ask: (harness: Harness) => Promise<boolean>): Promise<void> {
    const harness = harnessWith(id)
    if (!harness) return this.open(id)
    // The answer can come long after the question.
    if ((await ask(harness)) && !this.closing && !this.session.isEnded) await this.session.reopen(id)
  }

  /** Gives a harness its door. False when it has to work with step files. */
  private async connect({ id, label, refreshesTools }: Harness): Promise<boolean> {
    const { server, wiring, ui, version, folder } = this.deps
    let opened = this.doors.get(id)
    if (!opened) {
      const activity = new HookActivity(folder.root, () => this.session.harnessStopped(id))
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
    await Promise.all([wiring.remove(), ...[...this.doors.values()].map(({ door }) => door.close())])
    this.onClosed()
  }
}
