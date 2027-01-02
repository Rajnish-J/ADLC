// The command that connects GitHub: in the web app, or with an access token of GitHub that the person pastes here. The
// token goes to the platform and is not kept in VS Code (#243).
import {
  GITHUB_TOKEN_PAGE,
  GITHUB_TOKEN_RIGHTS,
  SaveGitHubTokenInputSchema,
  type GitHubAuthorization,
} from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import { COMMANDS } from './commands.js'
import type { GitHubAccount } from './platform/gitHubAccount.js'
import { openPage, withPlatform, type PlatformAccess } from './signIn.js'

const TITLE = 'Connect GitHub'
const IN_BROWSER = 'Connect in the browser'
const PASTE = 'Paste a GitHub access token'
const NEW_TOKEN = 'Create a token on GitHub'

export const nameOf = ({ login }: GitHubAuthorization) => (login ? `@${login}` : 'GitHub')

const problemOf = (token: string) =>
  SaveGitHubTokenInputSchema.safeParse({ token }).success
    ? undefined
    : 'Paste the whole fine-grained token. It starts with github_pat_. Classic tokens (ghp_) are not taken.'

export function registerConnectGitHub(access: PlatformAccess, account: GitHubAccount): vscode.Disposable {
  return vscode.commands.registerCommand(COMMANDS.connectGitHub, () =>
    withPlatform(access, 'connect GitHub', async (webUrl) => {
      const now = account.current
      const choice = await vscode.window.showQuickPick(
        [
          { label: IN_BROWSER, detail: `Opens your account in ${PLATFORM_NAME}.` },
          { label: PASTE, detail: 'For repositories only. It does not sign you in.' },
          { label: NEW_TOKEN, detail: `It needs ${GITHUB_TOKEN_RIGHTS}.` },
        ],
        { title: TITLE, placeHolder: now ? `${nameOf(now)} is connected` : 'No GitHub account is connected' },
      )
      if (choice?.label === IN_BROWSER) await openPage(`${webUrl}/account`)
      if (choice?.label === NEW_TOKEN) await openPage(GITHUB_TOKEN_PAGE)
      if (choice?.label === PASTE) await pasteToken(access, account)
    }),
  )
}

async function pasteToken({ connection }: PlatformAccess, account: GitHubAccount): Promise<void> {
  const token = await vscode.window.showInputBox({
    title: TITLE,
    prompt: `A fine-grained access token of GitHub. It needs ${GITHUB_TOKEN_RIGHTS}`,
    placeHolder: 'github_pat_…',
    password: true,
    ignoreFocusOut: true,
    validateInput: problemOf,
  })
  if (token === undefined || problemOf(token)) return
  const saved = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: 'Checking the token at GitHub' },
    () => connection.call((client) => client.saveGitHubToken({ token: token.trim() })),
  )
  account.set(saved)
  void vscode.window.showInformationMessage(
    `${nameOf(saved)} is connected, here and in the web app. ${PLATFORM_NAME} keeps the token, and VS Code does not.`,
  )
}
