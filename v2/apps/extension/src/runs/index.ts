// Runs in VS Code: this window as a place where they can happen, the links to them, and the commands.
import { randomUUID } from 'node:crypto'
import { ADLC_HARNESS, RunClientIdSchema } from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import manifest from '../../package.json' with { type: 'json' }
import { registerBenchmarks } from '../benchmarks/index.js'
import type { BenchmarkRunner } from '../benchmarks/runner.js'
import { COMMANDS } from '../commands.js'
import { registerTests, withNotice } from '../debug/index.js'
import type { TestDesk } from '../debug/desk.js'
import type { TestPlace } from '../debug/testRun.js'
import { registerEnvironment } from '../environment/index.js'
import { thisComputer } from '../environment/identity.js'
import type { Environment } from '../environment/index.js'
import { gitPath } from '../discovery/branch.js'
import { runPage } from '../links.js'
import { LoopbackServer } from '../mcp/server.js'
import { openPage, withPlatform, type PlatformAccess } from '../signIn.js'
import type { ActiveRunDeps } from './activeRun.js'
import { WorkFolder } from './folder.js'
import { GitFiles } from './git.js'
import { HARNESSES } from './harnesses.js'
import { CodeConsent } from './consent.js'
import { RunManager, WINDOW_KEY } from './manager.js'
import { isInstalled } from './openHarness.js'
import { startRun, type StoryRef } from './startRun.js'
import { ChatServer, runUi } from './ui.js'
import { HarnessWindow } from './window.js'
import { Wiring, type ChangedConfig } from './wiring.js'

/** As in the manifest. */
export const MCP_PROVIDER_ID = 'adlc.run'
const CONFIGS_KEY = 'adlc.changedConfigs'
/** How long a link waits for the sign-in that is being checked. */
const CONNECT_WAIT_MS = 10_000

export interface RunsDeps extends PlatformAccess {
  /** Of this workspace. */
  memento: vscode.Memento
  /** Of this computer. */
  globalState: vscode.Memento
  /** A folder for the extension that every window shares. */
  storage: string
  /** What the coding agent of ADLC needs. */
  ownAgent: ActiveRunDeps['ownAgent']
}

export interface Runs {
  manager: RunManager
  tests: TestDesk
  benchmarks: BenchmarkRunner
  environment: Pick<Environment, 'desk' | 'reporter'>
  startRun: (story?: StoryRef, instructions?: string) => Promise<boolean>
  /** Does what a link to this extension asks for. One that is not known does nothing. */
  openLink: (path: string, parameters: URLSearchParams) => Promise<void>
  disposables: vscode.Disposable[]
}

export function registerRuns({ connection, ready, memento, globalState, storage, ownAgent }: RunsDeps): Runs {
  const folder = () => vscode.workspace.workspaceFolders?.find(({ uri }) => uri.scheme === 'file')
  const chatServer = new ChatServer(manifest.version)
  const recordingItem = vscode.window.createStatusBarItem('adlc.recording', vscode.StatusBarAlignment.Left)
  recordingItem.name = `${PLATFORM_NAME} recording`
  const place = placeFinder(folder, memento)
  const call = connection.call.bind(connection) as ActiveRunDeps['call']
  const consent = new CodeConsent(call)
  const harnesses = async () => {
    if (!place()) return []
    const found = HARNESSES.filter(isInstalled).map(({ id }) => id)
    return (await consent.isGiven()) ? found : found.filter((id) => id !== ADLC_HARNESS)
  }
  // The rules of a project are checked with git, so no run starts without it.
  const features = async () => ['checks', 'environment', ...((await place()?.git.isReady()) ? ['git'] : [])]
  const computer = thisComputer(storage)
  const window = new HarnessWindow(windowId(memento), call, harnesses, features, computer)
  const manager = new RunManager({
    call,
    window,
    server: new LoopbackServer(),
    ui: runUi(
      chatServer,
      recordingItem,
      () => folder()?.name ?? '',
      () => connection.webUrl,
    ),
    version: manifest.version,
    ownAgent,
    runTests: (input) => withNotice(tests.desk, input),
    environment: {
      get desk() {
        return environment.desk
      },
      report: (check) => environment.reporter.checked(check),
    },
    place,
    isFocused: () => vscode.window.state.focused,
    state: () => connection.state,
    memento,
    onRunStarted: (run) => void environment.runChanged(run),
    onRunEnded: () => {
      void environment.runChanged(null)
      void benchmarks.runner.look()
    },
  })
  const benchmarks = registerBenchmarks({ connection, ready, runs: manager, place, memento: globalState })
  const environment = registerEnvironment({
    connection,
    place,
    activeRun: () => manager.activeRun,
    clientId: () => window.id,
    storage,
    computer,
    memento,
    globalState,
  })
  const tests = registerTests({
    call,
    clientId: () => window.id,
    activeRun: () => {
      const { activeRun, activeStep } = manager
      return activeRun && { ...activeRun, ...(activeStep ? { stepId: activeStep } : {}) }
    },
    isPaused: () => manager.isPaused,
    beforeTests: () => manager.beforeTests(),
    place,
    memento,
    agreed: () => benchmarks.runner.agreed,
  })
  const start: Runs['startRun'] = (story, instructions) =>
    startRun({ connection, ready, runs: manager, canStartHere: environment.canStartHere, consent }, story, instructions)

  const openRun = async () => {
    const run = manager.activeRun
    if (!run) return void vscode.window.showInformationMessage('No run is going on in this window.')
    await withPlatform(
      { connection, ready },
      'open the run',
      async (webUrl) => void (await openPage(runPage(webUrl, run))),
    )
  }
  const connected = async () => {
    await ready
    for (let waited = 0; connection.state.status === 'connecting' && waited < CONNECT_WAIT_MS; waited += 100) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
  const openLink: Runs['openLink'] = async (path, parameters) => {
    if (path === '/tests') return tests.openLink(parameters)
    const [project, run] = [parameters.get('project'), parameters.get('run')]
    if (!['/run', '/restore', '/benchmark', '/environment'].includes(path)) return
    await connected()
    if (path === '/benchmark') return benchmarks.openLink(parameters)
    if (path === '/environment') return environment.openLink(parameters)
    if (path === '/run') await manager.openLink(project, run)
    else await manager.openRestoreLink(project, run, parameters.get('step'))
  }
  const beat = () => void window.beat().catch(() => {})
  const lookHere = () => {
    beat()
    void manager.look()
  }
  return {
    manager,
    tests: tests.desk,
    benchmarks: benchmarks.runner,
    environment,
    startRun: start,
    openLink,
    disposables: [
      ...tests.disposables,
      ...benchmarks.disposables,
      ...environment.disposables,
      chatServer,
      recordingItem,
      vscode.lm.registerMcpServerDefinitionProvider(MCP_PROVIDER_ID, chatServer),
      vscode.commands.registerCommand(COMMANDS.startRun, (node?: { story?: StoryRef }) => start(node?.story)),
      vscode.commands.registerCommand(COMMANDS.openRun, openRun),
      vscode.commands.registerCommand(COMMANDS.toggleRecording, () => manager.toggleRecording()),
      vscode.commands.registerCommand(COMMANDS.continueAgent, () => manager.goOn()),
      vscode.extensions.onDidChange(beat),
      vscode.workspace.onDidGrantWorkspaceTrust(lookHere),
      vscode.workspace.onDidChangeWorkspaceFolders(lookHere),
      vscode.window.onDidChangeWindowState(({ focused }) => {
        if (focused) void manager.look()
      }),
    ],
  }
}

/** After a restart the same as before it, when the workspace had a run then. The run is for that window only. */
const windowId = (memento: vscode.Memento) => RunClientIdSchema.safeParse(memento.get(WINDOW_KEY)).data ?? randomUUID()

/** Where a run works: the first open folder. It stays the same object, because it knows what was changed. */
function placeFinder(folder: () => vscode.WorkspaceFolder | undefined, memento: vscode.Memento) {
  let found: { root: string; place: Pick<ActiveRunDeps, 'folder' | 'git' | 'wiring'> & TestPlace } | null = null
  return () => {
    const root = folder()?.uri.fsPath
    if (!root || !vscode.workspace.isTrusted) return null
    if (found?.root !== root) {
      const work = new WorkFolder(root)
      // Each folder of a workspace has its own list, so that none is cleaned up in the wrong one.
      const key = `${CONFIGS_KEY}:${root}`
      const store = {
        get: () => memento.get<ChangedConfig[]>(key, []),
        set: async (files: ChangedConfig[]) => memento.update(key, files.length > 0 ? files : undefined),
      }
      const git = new GitFiles(root, gitPath)
      found = { root, place: { folder: work, git, wiring: new Wiring(work, git, store) } }
    }
    return found.place
  }
}
