// The links that open VS Code. VS Code gives an extension one handler, so each part takes its links from here.
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import type { BrowserSignIn } from './platform/browserSignIn.js'
import type { OpenLinks } from './open/index.js'
import type { Runs } from './runs/index.js'

/** What belongs to a run, a benchmark or an environment. Each needs somebody who is signed in. */
const RUN_LINKS = ['/run', '/restore', '/tests', '/benchmark', '/environment']

export interface LinkDeps {
  browser: Pick<BrowserSignIn, 'arrive'>
  runs: Pick<Runs, 'openLink'>
  open: Pick<OpenLinks, 'open' | 'signedIn'>
}

export const registerLinks = ({ browser, runs, open }: LinkDeps): vscode.Disposable =>
  vscode.window.registerUriHandler({
    handleUri: async ({ path, query }) => {
      const parameters = new URLSearchParams(query)
      if (path === '/open') return open.open(parameters)
      if (RUN_LINKS.includes(path)) return (await open.signedIn()) ? runs.openLink(path, parameters) : undefined
      if (path !== '/signed-in') return
      if (browser.arrive(parameters.get('state'), parameters.get('code'))) return
      // Used already, from another window, or made by somebody else. What it holds is worth nothing here.
      void vscode.window.showWarningMessage(
        `This window did not ask for that sign-in, or does not wait for it any more. Sign in to ${PLATFORM_NAME} here again.`,
      )
    },
  })
