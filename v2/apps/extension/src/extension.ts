// Entry point VS Code loads: the connection to the platform and everything that uses it.
import { useGrammars } from '@adlc/code'
import { PLATFORM_NAME } from '@adlc/core'
import { join } from 'node:path'
import * as vscode from 'vscode'
import { registerAgentUi } from './agent/ask.js'
import { vscodeEditor } from './agent/editor.js'
import { CodingChat } from './chat/coding.js'
import { registerChat } from './chat/participant.js'
import { registerCommands } from './commands.js'
import { registerConnectGitHub } from './connectGitHub.js'
import { gitPath } from './discovery/branch.js'
import { registerDiscovery } from './discovery/index.js'
import { registerLinks } from './linkHandler.js'
import { registerLocalMcp } from './mcp/localCommand.js'
import type { LocalMcpServers } from './mcp/localServers.js'
import { registerNewProject } from './newProject/index.js'
import { registerOpenLinks } from './open/index.js'
import { BrowserSignIn } from './platform/browserSignIn.js'
import { PlatformClient } from './platform/client.js'
import { Connection, type ConnectionState } from './platform/connection.js'
import { CREDENTIALS_KEY, CredentialStore } from './platform/credentials.js'
import { GitHubAccount } from './platform/gitHubAccount.js'
import { LiveEvents } from './platform/liveEvents.js'
import { registerRuns, type Runs } from './runs/index.js'
import { RefusedNotice } from './signIn.js'
import { showState } from './statusBar.js'
import { registerStories } from './views/stories.js'

/** What other extensions receive from `getExtension(...).activate()`. */
export interface ExtensionApi {
  platform: string
}

/** Set while the extension is active. */
let runs: Runs | undefined
let localMcp: LocalMcpServers | undefined

export function activate(context: vscode.ExtensionContext): ExtensionApi {
  useGrammars(join(context.extensionPath, 'dist', 'grammars'))
  const item = vscode.window.createStatusBarItem('adlc.connection', vscode.StatusBarAlignment.Left)
  item.name = `${PLATFORM_NAME} connection`
  const refused = new RefusedNotice()
  const followers: { update(state: ConnectionState): void }[] = [refused]
  const connection = new Connection(
    new CredentialStore(context.secrets),
    ({ url, token }) => new PlatformClient(url, token),
    (state) => {
      // First, so that the status bar never shows the GitHub account of somebody else.
      gitHub.update(state)
      showState(item, state, gitHub.current)
      for (const follower of followers) follower.update(state)
    },
  )
  const gitHub = new GitHubAccount(connection, () => showState(item, connection.state, gitHub.current))
  showState(item, connection.state)

  // Resolves later than everything below runs, so nobody misses the first state.
  const ready = connection.reload()
  const access = { connection, ready }
  const stories = registerStories(access)
  const local = registerLocalMcp({ ...access, secrets: context.secrets, memento: context.workspaceState })
  localMcp = local.servers
  const agentUi = registerAgentUi()
  const ownAgent = {
    access: { connection, isTrusted: () => vscode.workspace.isTrusted },
    servers: local.servers,
    computer: { editor: vscodeEditor, git: gitPath },
    ui: agentUi.ui,
  }
  const started = registerRuns({
    ...access,
    ownAgent,
    memento: context.workspaceState,
    globalState: context.globalState,
    storage: context.globalStorageUri.fsPath,
  })
  runs = started
  const coding = new CodingChat({ ...access, ...ownAgent, memento: context.workspaceState, runs: started.manager })
  const browser = new BrowserSignIn()
  // Before anything else shows a folder: a link can wait for this one.
  const open = registerOpenLinks({
    ...access,
    runs: started,
    globalState: context.globalState,
    storage: context.globalStorageUri.fsPath,
  })
  const live = new LiveEvents(connection, (event) => {
    stories.tree.onEvent(event)
    started.manager.onEvent(event)
    started.benchmarks.onEvent(event)
    gitHub.onEvent(event)
  })
  followers.push(live, stories.tree, started.manager, started.benchmarks, started.environment.reporter)
  context.subscriptions.push(
    item,
    connection,
    live,
    ...stories.disposables,
    ...started.disposables,
    ...local.disposables,
    ...agentUi.disposables,
    coding,
    registerChat({ ...access, startRun: started.startRun, memento: context.workspaceState, coding }),
    registerNewProject({ ...access, extensionPath: context.extensionPath }),
    registerConnectGitHub(access, gitHub),
    ...registerCommands({ connection, ready, memento: context.globalState, browser }),
    ...registerDiscovery({ connection, ready, memento: context.workspaceState }),
    ...open.disposables,
    registerLinks({ browser, runs: started, open }),
    { dispose: () => browser.cancel() },
    // Every window hears about a change, the one that made it too.
    context.secrets.onDidChange(({ key }) => {
      if (key === CREDENTIALS_KEY) void connection.reload()
    }),
    vscode.window.onDidChangeWindowState(({ focused }) => {
      if (!focused) return
      refused.update(connection.state)
      void connection.recheck()
    }),
  )
  return { platform: PLATFORM_NAME }
}

/**
 * VS Code waits for this a few seconds: tests, services and local MCP servers are stopped, the settings of the harnesses
 * are put back, and the window signs off.
 */
export async function deactivate(): Promise<void> {
  await Promise.all([
    runs?.tests.dispose(),
    runs?.environment.desk.dispose(),
    runs?.benchmarks.dispose(),
    runs?.manager.dispose(),
    localMcp?.dispose(),
  ])
  runs = undefined
  localMcp = undefined
}
