// Sign in, sign out and open web.
import { ACCESS_TOKEN_PREFIX } from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import { PlatformError } from './platform/client.js'
import type { Connection } from './platform/connection.js'
import { parsePlatformUrl, tokenProblem } from './platform/credentials.js'

export const COMMANDS = {
  signIn: 'adlc.signIn',
  signOut: 'adlc.signOut',
  openWeb: 'adlc.openWeb',
  // Registered in discovery/index.ts.
  refreshDefinitions: 'adlc.refreshDefinitions',
  syncCatalog: 'adlc.syncCatalog',
  // Registered in runs/index.ts.
  startRun: 'adlc.startRun',
  openRun: 'adlc.openRun',
  toggleRecording: 'adlc.toggleRecording',
  continueAgent: 'adlc.continueAgent',
  // Registered in debug/index.ts.
  runTests: 'adlc.runTests',
  // Registered in benchmarks/index.ts.
  runBenchmark: 'adlc.runBenchmark',
  stopBenchmark: 'adlc.stopBenchmark',
  skipTry: 'adlc.skipTry',
  makeBenchmarkTask: 'adlc.makeBenchmarkTask',
  // Registered in environment/index.ts.
  checkEnvironment: 'adlc.checkEnvironment',
  startServices: 'adlc.startServices',
  stopServices: 'adlc.stopServices',
  showServiceLog: 'adlc.showServiceLog',
  proposeEnvironment: 'adlc.proposeEnvironment',
  prepareEnvironment: 'adlc.prepareEnvironment',
  makeEnvironment: 'adlc.makeEnvironment',
  deleteEnvironment: 'adlc.deleteEnvironment',
  // Registered in newProject/index.ts.
  newProject: 'adlc.newProject',
  // Registered in mcp/localCommand.ts.
  testMcpServer: 'adlc.testMcpServer',
  // Registered in chat/coding.ts.
  chooseMcpServers: 'adlc.chooseMcpServers',
  // Registered in views/stories.ts.
  openStory: 'adlc.openStory',
  refreshStories: 'adlc.refreshStories',
} as const

const DEFAULT_URL = 'http://127.0.0.1:4000'
/** The last address that worked. It stays after signing out, to fill in the next sign-in. */
export const LAST_URL_KEY = 'adlc.lastUrl'

export interface CommandDeps {
  connection: Connection
  /** Resolves once the stored sign-in is known. A command can be what starts the extension. */
  ready: Promise<void>
  memento: vscode.Memento
}

export function registerCommands(deps: CommandDeps): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand(COMMANDS.signIn, () => signIn(deps)),
    vscode.commands.registerCommand(COMMANDS.signOut, () => signOut(deps)),
    vscode.commands.registerCommand(COMMANDS.openWeb, () => openWeb(deps)),
  ]
}

const withProgress = <T>(title: string, task: () => Promise<T>) =>
  vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, task)

async function signIn({ connection, memento }: CommandDeps): Promise<void> {
  let enteredUrl = memento.get<string>(LAST_URL_KEY, DEFAULT_URL)
  for (;;) {
    const title = `Sign in to ${PLATFORM_NAME}`
    const urlInput = await vscode.window.showInputBox({
      title,
      prompt: 'Platform URL: the address of the API',
      value: enteredUrl,
      ignoreFocusOut: true,
      validateInput: (value) => {
        const parsed = parsePlatformUrl(value)
        return 'problem' in parsed ? parsed.problem : undefined
      },
    })
    const parsed = urlInput === undefined ? null : parsePlatformUrl(urlInput)
    if (!parsed || 'problem' in parsed) return
    const { url } = parsed
    const token = await vscode.window.showInputBox({
      title,
      prompt: 'Personal access token. Create one in the web app under Settings, Access tokens',
      placeHolder: `${ACCESS_TOKEN_PREFIX}…`,
      password: true,
      ignoreFocusOut: true,
      validateInput: tokenProblem,
    })
    if (token === undefined || tokenProblem(token)) return
    try {
      const me = await withProgress(`Signing in to ${PLATFORM_NAME}`, () => connection.signIn(url, token.trim()))
      await memento.update(LAST_URL_KEY, url)
      void vscode.window.showInformationMessage(`Signed in to ${PLATFORM_NAME} as ${me.user.displayName}.`)
      return
    } catch (error) {
      const reason = error instanceof PlatformError ? error.message : 'VS Code could not store the access token.'
      const retry = await vscode.window.showErrorMessage(`Sign-in failed. ${reason}`, 'Try again')
      if (!retry) return
      enteredUrl = url
    }
  }
}

async function signOut({ connection, ready }: CommandDeps): Promise<void> {
  await ready
  if (connection.state.status === 'signedOut') {
    void vscode.window.showInformationMessage(`You are not signed in to ${PLATFORM_NAME}.`)
    return
  }
  let isRevoked: boolean
  try {
    isRevoked = await withProgress(`Signing out of ${PLATFORM_NAME}`, () => connection.signOut())
  } catch {
    void vscode.window.showErrorMessage('VS Code could not remove the access token. Try to sign out again.')
    return
  }
  if (isRevoked) {
    void vscode.window.showInformationMessage(`Signed out of ${PLATFORM_NAME}. The access token is revoked.`)
  } else {
    void vscode.window.showWarningMessage(
      'Signed out on this computer, but the access token could not be revoked and still works. ' +
        'Revoke it in the web app under Settings, Access tokens.',
    )
  }
}

async function openWeb({ connection, ready }: CommandDeps): Promise<void> {
  await ready
  const { webUrl } = connection
  if (webUrl) {
    await vscode.env.openExternal(vscode.Uri.parse(webUrl, true))
    return
  }
  const choice = await vscode.window.showInformationMessage(
    `Sign in to ${PLATFORM_NAME} to open the web app.`,
    'Sign in',
  )
  if (choice) await vscode.commands.executeCommand(COMMANDS.signIn)
}
