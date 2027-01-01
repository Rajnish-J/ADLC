// The links that open VS Code. VS Code gives an extension one handler, so each part takes its links from here.
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import type { BrowserSignIn } from './platform/browserSignIn.js'
import type { Runs } from './runs/index.js'

export interface LinkDeps {
  browser: Pick<BrowserSignIn, 'arrive'>
  runs: Pick<Runs, 'openLink'>
}

export const registerLinks = ({ browser, runs }: LinkDeps): vscode.Disposable =>
  vscode.window.registerUriHandler({
    handleUri: async ({ path, query }) => {
      const parameters = new URLSearchParams(query)
      if (path !== '/signed-in') return runs.openLink(path, parameters)
      if (browser.arrive(parameters.get('state'), parameters.get('code'))) return
      // Used already, from another window, or made by somebody else. What it holds is worth nothing here.
      void vscode.window.showWarningMessage(
        `This window did not ask for that sign-in, or does not wait for it any more. Sign in to ${PLATFORM_NAME} here again.`,
      )
    },
  })
