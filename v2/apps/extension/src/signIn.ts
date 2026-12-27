// What needs the platform offers to sign in when nobody is.
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import { COMMANDS } from './commands.js'
import { PlatformError, type PlatformClient } from './platform/client.js'
import type { Connection } from './platform/connection.js'

/** @param purpose For example "start a run". */
export async function offerSignIn(purpose: string): Promise<void> {
  if (await vscode.window.showInformationMessage(`Sign in to ${PLATFORM_NAME} to ${purpose}.`, 'Sign in')) {
    await vscode.commands.executeCommand(COMMANDS.signIn)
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
