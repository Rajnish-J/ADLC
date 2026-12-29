// What the person sees of the runs: questions, notices and the page of the run in the browser.
import type { RunStatus } from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import { runPage } from '../links.js'
import type { Door } from '../mcp/server.js'
import { openPage } from '../signIn.js'
import { showRecording } from '../statusBar.js'
import type { ActiveRunInfo } from './activeRun.js'
import type { ManagerUi } from './manager.js'
import { openHarness } from './openHarness.js'

const START = 'Start'
const REVIEW = 'Review in browser'
const OPEN = 'Open in browser'
const CONTINUE = 'Continue'
const USE_FILES = 'Use step files'

const ENDINGS: Partial<Record<RunStatus, string>> = {
  completed: 'is complete',
  failed: 'failed',
  cancelled: 'was cancelled',
  expired: 'expired',
}

/** Offers the run's MCP server to the agents that are part of VS Code, such as Copilot. */
export class ChatServer implements vscode.McpServerDefinitionProvider<vscode.McpHttpServerDefinition> {
  private readonly changed = new vscode.EventEmitter<void>()
  readonly onDidChangeMcpServerDefinitions = this.changed.event
  private door: Door | null = null

  constructor(private readonly version: string) {}

  set(door: Door | null): void {
    if (door === this.door) return
    this.door = door
    this.changed.fire()
  }

  provideMcpServerDefinitions(): vscode.McpHttpServerDefinition[] {
    if (!this.door) return []
    const { mcpUrl, token } = this.door
    const headers = { Authorization: `Bearer ${token}` }
    return [new vscode.McpHttpServerDefinition(PLATFORM_NAME, vscode.Uri.parse(mcpUrl, true), headers, this.version)]
  }

  dispose(): void {
    this.changed.dispose()
  }
}

export function runUi(
  chatServer: ChatServer,
  recordingItem: vscode.StatusBarItem,
  folderName: () => string,
  webUrl: () => string | null,
): ManagerUi {
  const inBrowser = async (choice: Thenable<string | undefined>, run: ActiveRunInfo) => {
    const url = webUrl()
    if ((await choice) && url) await openPage(runPage(url, run))
  }
  const { window } = vscode
  return {
    openHarness,
    setChatServer: (door) => chatServer.set(door),
    askToStart: async ({ name, title, workflow, harnesses }, isUrgent) => {
      const question = `Start ${name} in ${harnesses}?`
      const detail =
        `${title ? `${title}\n\n` : ''}The workflow "${workflow}" will work in the folder ${folderName()} and can ` +
        'change its files.'
      const choice = isUrgent
        ? await window.showInformationMessage(question, { modal: true, detail }, START)
        : await window.showInformationMessage(
            `${question} It will work in the folder ${folderName()}.`,
            START,
            'Not now',
          )
      return choice === START
    },
    offerReview: (run, { kind }) =>
      void inBrowser(
        window.showInformationMessage(
          kind === 'plan' ? `A plan of ${run.name} waits for approval.` : `${run.name} waits for a decision.`,
          REVIEW,
        ),
        run,
      ),
    offerContinue: async ({ name }, { label }) =>
      (await window.showInformationMessage(`The next step of ${name} is ready for ${label}.`, CONTINUE)) === CONTINUE,
    offerFiles: async ({ name }, { label }) =>
      (await window.showWarningMessage(
        `${label} did not ask for its step of ${name} yet. If you sent its first message and it does not know the ` +
          `${PLATFORM_NAME} tools, it can work with step files instead.`,
        USE_FILES,
      )) === USE_FILES,
    showEnd: (run, status) => {
      const message = `${run.name} ${ENDINGS[status] ?? 'is over'}.`
      const show = status === 'failed' ? window.showWarningMessage : window.showInformationMessage
      void inBrowser(show(message, OPEN), run)
    },
    showRecording: (recording) => showRecording(recordingItem, recording),
    inform: (message) => void window.showInformationMessage(message),
    warn: (message) => void window.showWarningMessage(message),
  }
}
