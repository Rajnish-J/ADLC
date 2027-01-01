// What needs the platform offers to sign in when nobody is.
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import { COMMANDS } from './commands.js'
import { PlatformError, type PlatformClient } from './platform/client.js'
import type { Connection, ConnectionState } from './platform/connection.js'

/** @param purpose For example "start a run". */
export async function offerSignIn(purpose: string): Promise<void> {
  if (await vscode.window.showInformationMessage(`Sign in to ${PLATFORM_NAME} to ${purpose}.`, 'Sign in')) {
    await vscode.commands.executeCommand(COMMANDS.signIn)
  }
}

/** Says once that the platform does not accept this computer any more, in the window that the person looks at. */
export class RefusedNotice {
  private isShown = false

  update({ status }: ConnectionState): void {
    if (status !== 'refused') {
      this.isShown = false
      return
    }
    if (this.isShown || !vscode.window.state.focused) return
    this.isShown = true
    const text = `${PLATFORM_NAME} does not accept the sign-in of this computer any more. It was removed or has ended.`
    void vscode.window.showWarningMessage(text, 'Sign in').then((choice) => {
      if (choice) void vscode.commands.executeCommand(COMMANDS.signIn)
    })
  }
}

export interface PlatformAccess {
  connection: Connection<PlatformClient>
  /** Resolves once the stored sign-in is known. */
  ready: Promise<void>
}

/** Does something with the platform. Offers to sign in when nobody is, and says what went wrong. */
export async function withPlatform(
  { connection, ready }: PlatformAccess,
  purpose: string,
  work: (webUrl: string) => Promise<void>,
): Promise<void> {
  await ready
  const { status } = connection.state
  const { webUrl } = connection
  if (status === 'signedOut' || status === 'refused' || !webUrl) return offerSignIn(purpose)
  try {
    await work(webUrl)
  } catch (error) {
    if (error instanceof PlatformError && error.failure === 'refused') return offerSignIn(purpose)
    const reason = error instanceof PlatformError ? error.message : 'Something went wrong. Try again.'
    void vscode.window.showErrorMessage(`Could not ${purpose}. ${reason}`)
  }
}

export const openPage = (url: string) => vscode.env.openExternal(vscode.Uri.parse(url, true))
