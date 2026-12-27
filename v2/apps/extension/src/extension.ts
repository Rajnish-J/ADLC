// Entry point VS Code loads: the connection to the platform, its status bar item and its commands, and discovery.
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import { registerCommands } from './commands.js'
import { registerDiscovery } from './discovery/index.js'
import { PlatformClient } from './platform/client.js'
import { Connection } from './platform/connection.js'
import { CREDENTIALS_KEY, CredentialStore } from './platform/credentials.js'
import { showState } from './statusBar.js'

/** What other extensions receive from `getExtension(...).activate()`. */
export interface ExtensionApi {
  platform: string
}

export function activate(context: vscode.ExtensionContext): ExtensionApi {
  const item = vscode.window.createStatusBarItem('adlc.connection', vscode.StatusBarAlignment.Left)
  item.name = `${PLATFORM_NAME} connection`
  const connection = new Connection(
    new CredentialStore(context.secrets),
    ({ url, token }) => new PlatformClient(url, token),
    (state) => showState(item, state),
  )
  showState(item, connection.state)

  const ready = connection.reload()
  context.subscriptions.push(
    item,
    connection,
    ...registerCommands({ connection, ready, memento: context.globalState }),
    ...registerDiscovery({ connection, ready, memento: context.workspaceState }),
    // Every window hears about a change, the one that made it too.
    context.secrets.onDidChange(({ key }) => {
      if (key === CREDENTIALS_KEY) void connection.reload()
    }),
    vscode.window.onDidChangeWindowState(({ focused }) => {
      if (focused) void connection.recheck()
    }),
  )
  return { platform: PLATFORM_NAME }
}

export function deactivate(): void {}
