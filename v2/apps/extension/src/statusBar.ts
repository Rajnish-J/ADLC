// The status bar: the connection, and whether a run is recorded.
import type { GitHubAuthorization } from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import { COMMANDS } from './commands.js'
import type { ConnectionState } from './platform/connection.js'
import type { Recording } from './runs/activeRun.js'

export interface StatusBarContent {
  text: string
  /** Plain text, so that nothing in a person's name is read as Markdown. */
  tooltip: string
  command: string | undefined
  isWarning: boolean
}

/** Undefined while the platform did not say, or cannot. */
type GitHubAccount = GitHubAuthorization | null | undefined

function gitHubLine(account: GitHubAccount): string {
  if (account === undefined) return ''
  if (account === null) return `\nGitHub: not connected. Run "${PLATFORM_NAME}: Connect GitHub"`
  return `\nGitHub: ${account.login ? `@${account.login}` : 'connected'}`
}

export function statusBarContent(state: ConnectionState, account?: GitHubAccount): StatusBarContent {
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
        tooltip:
          `${state.me.user.displayName}, ${state.me.organization.name}\n${state.url}` +
          `${gitHubLine(account)}\nClick to open the web app`,
        command: COMMANDS.openWeb,
        isWarning: false,
      }
    case 'offline':
      return {
        text: `$(debug-disconnect) ${PLATFORM_NAME}: Offline`,
        tooltip: `${state.reason}\nTrying again every minute. Click to sign in with another address`,
        command: COMMANDS.signIn,
        isWarning: true,
      }
    case 'refused':
      return {
        text: `$(warning) ${PLATFORM_NAME}: Sign in again`,
        tooltip: `This computer is not signed in to ${state.url} any more. Click to sign in again`,
        command: COMMANDS.signIn,
        isWarning: true,
      }
  }
}

export function showState(item: vscode.StatusBarItem, state: ConnectionState, account?: GitHubAccount): void {
  const { text, tooltip, command, isWarning } = statusBarContent(state, account)
  item.text = text
  item.tooltip = tooltip
  item.command = command
  item.backgroundColor = isWarning ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined
  item.show()
}

const STILL_SENT =
  'Results of steps and tests are still sent, and for the rules of the project also the names of changed files and ' +
  'where a secret was found.'

export function recordingContent({ name, isPaused, isExtended }: Recording): Omit<StatusBarContent, 'command'> {
  if (isPaused) {
    return {
      text: '$(debug-pause) Recording paused',
      tooltip: `What the coding agent does for ${name} is not recorded now. ${STILL_SENT}\nClick to go on`,
      isWarning: true,
    }
  }
  const what = isExtended
    ? 'its tools and files, and also commands, their output and what changed in the files'
    : 'the names of its tools and files, and how commands ended. No commands, no output and no content of files'
  return {
    text: `$(record) Recording ${name}`,
    tooltip: `${PLATFORM_NAME} records what the coding agent does for ${name}: ${what}.\nClick to pause`,
    isWarning: false,
  }
}

/** Null when no run is recorded. */
export function showRecording(item: vscode.StatusBarItem, recording: Recording | null): void {
  if (!recording) return item.hide()
  const { text, tooltip, isWarning } = recordingContent(recording)
  item.text = text
  item.tooltip = tooltip
  item.command = COMMANDS.toggleRecording
  item.backgroundColor = isWarning ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined
  item.show()
}
