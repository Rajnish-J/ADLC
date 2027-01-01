// Local MCP servers in VS Code: the questions before one starts, and the command that tests one.
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import { COMMANDS } from '../commands.js'
import { withPlatform, type PlatformAccess } from '../signIn.js'
import { LocalMcpServers, LocalServerProblem, type StartQuestion } from './localServers.js'

const START = 'Start'
const ENTER_AGAIN = 'Enter values again'

async function confirmStart({ name, command, folder, envNames }: StartQuestion): Promise<boolean> {
  const detail = [
    command,
    `It runs on this computer in ${folder}, with your rights. An admin of your organization chose it, in ${PLATFORM_NAME}.`,
    envNames.length > 0 && `It gets the values that you give for: ${envNames.join(', ')}.`,
    'You are asked again when any of this changes.',
  ]
  const options = { modal: true, detail: detail.filter(Boolean).join('\n\n') }
  return (await vscode.window.showWarningMessage(`Start the MCP server "${name}"?`, options, START)) === START
}

const askValue = async (server: string, name: string) =>
  vscode.window.showInputBox({
    title: `MCP server ${server}`,
    prompt: `Value of ${name}. It stays on this computer, in the secret storage of VS Code.`,
    password: true,
    ignoreFocusOut: true,
  })

export function registerLocalMcp(access: PlatformAccess & { secrets: vscode.SecretStorage; memento: vscode.Memento }): {
  servers: LocalMcpServers
  disposables: vscode.Disposable[]
} {
  const { connection, secrets, memento } = access
  const servers = new LocalMcpServers({
    root: () => {
      const folder = vscode.workspace.workspaceFolders?.find(({ uri }) => uri.scheme === 'file')
      return folder && vscode.workspace.isTrusted ? folder.uri.fsPath : null
    },
    platform: () => connection.webUrl ?? '',
    memento,
    secrets,
    confirm: confirmStart,
    askValue,
  })
  const test = () =>
    withPlatform(access, 'test a local MCP server', async () => {
      const { servers: all } = await connection.call((client) => client.mcpServers())
      const local = all.filter(({ transport, enabled }) => transport === 'stdio' && enabled)
      if (local.length === 0) {
        void vscode.window.showInformationMessage('Your organization has no local MCP server.')
        return
      }
      const items = local.map((server) => ({ label: server.name, description: server.command ?? '', server }))
      const choice = await vscode.window.showQuickPick(items, { placeHolder: 'Which server?' })
      if (choice) await tryServer(servers, choice.server)
    })
  return { servers, disposables: [vscode.commands.registerCommand(COMMANDS.testMcpServer, test)] }
}

async function tryServer(servers: LocalMcpServers, server: Parameters<LocalMcpServers['start']>[0]): Promise<void> {
  for (;;) {
    try {
      const options = {
        location: vscode.ProgressLocation.Notification,
        title: `Starting ${server.name}`,
        cancellable: true,
      }
      const tools = await vscode.window.withProgress(options, async (_progress, token) => {
        const stop = new AbortController()
        const subscription = token.onCancellationRequested(() => stop.abort())
        try {
          const started = await servers.start(server, stop.signal)
          await started.close()
          return started.tools
        } catch (error) {
          if (stop.signal.aborted) return null
          throw error
        } finally {
          subscription.dispose()
        }
      })
      if (!tools) return
      const names = tools.slice(0, 10).map(({ name }) => name)
      const more = tools.length > names.length ? ` and ${tools.length - names.length} more` : ''
      const found = tools.length > 0 ? `It has these tools: ${names.join(', ')}${more}.` : 'It has no tools.'
      void vscode.window.showInformationMessage(`${server.name} works. ${found}`)
      return
    } catch (error) {
      if (!(error instanceof LocalServerProblem)) throw error
      const buttons = server.envNames.length > 0 ? [ENTER_AGAIN] : []
      if ((await vscode.window.showErrorMessage(error.message, ...buttons)) !== ENTER_AGAIN) return
      await servers.forgetValues(server)
    }
  }
}
