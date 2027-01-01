// Brings a coding agent to the front with its first message. Each extension has its own way, and none of them promises
// that it stays, so there is always the clipboard.
import * as vscode from 'vscode'
import type { Harness } from './harnesses.js'

/** The one of ADLC is always there. Whether it may work is a setting of the project. */
export const isInstalled = ({ extensionId }: Harness) =>
  extensionId === undefined || vscode.extensions.getExtension(extensionId) !== undefined

/** What shows the harness. It is fine when a version of the extension does not have the command. */
const SHOW: Record<string, string> = {
  codex: 'chatgpt.openSidebar',
  cline: 'claude-dev.SidebarProvider.focus',
  'roo-code': 'roo-cline.SidebarProvider.focus',
  'kilo-code': 'kilo-code.SidebarProvider.focus',
  continue: 'continue.focusContinueInput',
  gemini: 'cloudcode.gemini.chatView.focus',
}

async function runs(command: string, ...args: unknown[]): Promise<boolean> {
  try {
    await vscode.commands.executeCommand(command, ...args)
    return true
  } catch {
    return false
  }
}

export async function openHarness(harness: Harness, prompt: string): Promise<void> {
  const { id, label } = harness
  if (!isInstalled(harness)) {
    void vscode.window.showWarningMessage(
      `${label} is not installed in this VS Code. Install it to go on with the run.`,
    )
    return
  }
  if (id === 'claude-code') {
    // The first argument would be a session to go on with.
    if (!(await runs('claude-vscode.primaryEditor.open', undefined, prompt))) {
      const link = `${vscode.env.uriScheme}://anthropic.claude-code/open?prompt=${encodeURIComponent(prompt)}`
      if (!(await vscode.env.openExternal(vscode.Uri.parse(link, true)))) return paste(harness, prompt)
    }
    void vscode.window.showInformationMessage(`${label} is ready. Send its first message to start the step.`)
    return
  }
  if (id === 'copilot') {
    await runs('workbench.action.chat.newChat')
    if (await runs('workbench.action.chat.open', { query: prompt, mode: 'agent', isPartialQuery: false })) return
  }
  await paste(harness, prompt)
}

async function paste({ id, label }: Harness, prompt: string): Promise<void> {
  await vscode.env.clipboard.writeText(prompt)
  const show = SHOW[id]
  if (show) await runs(show)
  void vscode.window.showInformationMessage(`Paste the first message into ${label} to start the step. It is copied.`)
}
