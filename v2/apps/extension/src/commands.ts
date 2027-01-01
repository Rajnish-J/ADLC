// Sign in, sign out and open web.
import { hostname } from 'node:os'
import { ACCESS_TOKEN_PREFIX, EXTENSION_ID } from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import { computerName, type BrowserAnswer, type BrowserSignIn } from './platform/browserSignIn.js'
import { PlatformClient, PlatformError } from './platform/client.js'
import type { Connection } from './platform/connection.js'
import { parsePlatformUrl, tokenProblem } from './platform/credentials.js'

export const COMMANDS = {
  signIn: 'adlc.signIn',
  signInWithToken: 'adlc.signInWithToken',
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
  browser: BrowserSignIn
}

export function registerCommands(deps: CommandDeps): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand(COMMANDS.signIn, () => signIn(deps)),
    vscode.commands.registerCommand(COMMANDS.signInWithToken, () => signInWithToken(deps)),
    vscode.commands.registerCommand(COMMANDS.signOut, () => signOut(deps)),
    vscode.commands.registerCommand(COMMANDS.openWeb, () => openWeb(deps)),
  ]
}

const withProgress = <T>(title: string, task: () => Promise<T>) =>
  vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, task)

const TITLE = `Sign in to ${PLATFORM_NAME}`

/** The address of the API, or null when the person closed the box. */
async function askUrl(value: string): Promise<string | null> {
  const input = await vscode.window.showInputBox({
    title: TITLE,
    prompt: 'Platform URL: the address of the API',
    value,
    ignoreFocusOut: true,
    validateInput: (value) => {
      const parsed = parsePlatformUrl(value)
      return 'problem' in parsed ? parsed.problem : undefined
    },
  })
  const parsed = input === undefined ? null : parsePlatformUrl(input)
  return parsed && 'url' in parsed ? parsed.url : null
}

async function finish({ connection, memento }: CommandDeps, url: string, token: string, isOwn: boolean) {
  const me = await withProgress(`Signing in to ${PLATFORM_NAME}`, () => connection.signIn(url, token, isOwn))
  await memento.update(LAST_URL_KEY, url)
  void vscode.window.showInformationMessage(`Signed in to ${PLATFORM_NAME} as ${me.user.displayName}.`)
}

const reasonOf = (error: unknown) =>
  error instanceof PlatformError ? error.message : 'VS Code could not store the access token.'

/** Through the browser, so that nobody copies a token. */
async function signIn(deps: CommandDeps): Promise<void> {
  const url = await askUrl(deps.memento.get<string>(LAST_URL_KEY, DEFAULT_URL))
  if (url === null) return
  let problem: string | null
  try {
    problem = await signInByBrowser(deps, url)
  } catch (error) {
    problem = reasonOf(error)
  }
  if (problem === null) return
  const choice = await vscode.window.showErrorMessage(`Sign-in failed. ${problem}`, 'Try again', 'Paste a token')
  if (choice) await vscode.commands.executeCommand(choice === 'Try again' ? COMMANDS.signIn : COMMANDS.signInWithToken)
}

/** What went wrong, or null. */
async function signInByBrowser(deps: CommandDeps, url: string): Promise<string | null> {
  const client = new PlatformClient(url, null)
  const { webUrl } = await client.signInPlace()
  const { uriScheme } = vscode.env
  const from = { name: computerName(hostname()), editor: uriScheme, window: await windowNumber(uriScheme) }
  const asked = deps.browser.ask(webUrl, from)
  if (!asked) return 'The browser cannot come back to this editor.'
  if (!(await openPage(asked.page))) {
    deps.browser.cancel()
    return 'The browser could not be opened.'
  }
  const answer = await untilAnswer(deps.browser, asked.answer)
  if ('ended' in answer) return answer.ended === 'too_late' ? 'Nobody said yes in the browser.' : null
  const token = await client.signInComputer(answer.proof)
  try {
    await finish(deps, url, token, true)
  } catch (error) {
    // Nobody has it, so it must not stay in the list of the person.
    void new PlatformClient(url, token).revokeToken().catch(() => {})
    throw error
  }
  return null
}

const openPage = (page: string) => vscode.env.openExternal(vscode.Uri.parse(page, true))

const untilAnswer = (browser: BrowserSignIn, answer: Promise<BrowserAnswer>) =>
  vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `Say yes in the browser to sign in to ${PLATFORM_NAME}`,
      cancellable: true,
    },
    (_progress, token) => {
      token.onCancellationRequested(() => browser.cancel())
      return answer
    },
  )

/** VS Code puts the number of this window in a link that has to come back to it. */
async function windowNumber(scheme: string): Promise<string | undefined> {
  try {
    const back = await vscode.env.asExternalUri(vscode.Uri.parse(`${scheme}://${EXTENSION_ID}/signed-in`, true))
    return /(?:^|&)windowId=(\d+)/.exec(back.query)?.[1]
  } catch {
    // Then the link goes to the window that was used last.
    return undefined
  }
}

/** For computers without a browser. The token keeps its end date. */
async function signInWithToken(deps: CommandDeps): Promise<void> {
  let enteredUrl = deps.memento.get<string>(LAST_URL_KEY, DEFAULT_URL)
  for (;;) {
    const url = await askUrl(enteredUrl)
    if (url === null) return
    const token = await vscode.window.showInputBox({
      title: TITLE,
      prompt: 'Personal access token. Create one in the web app under Settings, Access tokens',
      placeHolder: `${ACCESS_TOKEN_PREFIX}…`,
      password: true,
      ignoreFocusOut: true,
      validateInput: tokenProblem,
    })
    if (token === undefined || tokenProblem(token)) return
    try {
      await finish(deps, url, token.trim(), false)
      return
    } catch (error) {
      const retry = await vscode.window.showErrorMessage(`Sign-in failed. ${reasonOf(error)}`, 'Try again')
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
