// The connection state in the status bar.
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import { COMMANDS } from './commands.js'
import type { ConnectionState } from './platform/connection.js'

export interface StatusBarContent {
  text: string
  /** Plain text, so that nothing in a person's name is read as Markdown. */
  tooltip: string
  command: string | undefined
  isWarning: boolean
}

export function statusBarContent(state: ConnectionState): StatusBarContent {
  switch (state.status) {
    case 'signedOut':
      return {
        text: `$(plug) ${PLATFORM_NAME}: Sign in`,
        tooltip: `Sign in to ${PLATFORM_NAME}`,
        command: COMMANDS.signIn,
        isWarning: false,
      }
    case 'connecting':
      return {
        text: `$(sync~spin) ${PLATFORM_NAME}: Connecting`,
        tooltip: `Connecting to ${PLATFORM_NAME}`,
        command: undefined,
        isWarning: false,
      }
    case 'connected':
      return {
        text: `$(pass) ${PLATFORM_NAME}: Connected`,
        tooltip: `${state.me.user.displayName}, ${state.me.organization.name}\n${state.url}\nClick to open the web app`,
        command: COMMANDS.openWeb,
        isWarning: false,
      }
    case 'offline':
      return {
        text: `$(debug-disconnect) ${PLATFORM_NAME}: Offline`,
        tooltip: `${state.reason}\nTrying again every minute. Click to sign in with another address or token`,
        command: COMMANDS.signIn,
        isWarning: true,
      }
    case 'refused':
      return {
        text: `$(warning) ${PLATFORM_NAME}: Sign in again`,
        tooltip: `Your access token for ${state.url} has expired or was revoked. Click to sign in with a new one`,
        command: COMMANDS.signIn,
        isWarning: true,
      }
  }
}

export function showState(item: vscode.StatusBarItem, state: ConnectionState): void {
  const { text, tooltip, command, isWarning } = statusBarContent(state)
  item.text = text
  item.tooltip = tooltip
  item.command = command
  item.backgroundColor = isWarning ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined
  item.show()
}
