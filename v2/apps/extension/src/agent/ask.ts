// How the coding agent asks in VS Code: a change as a diff, and a command word for word. Closing a question is a no.
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import type { OwnAgentUi } from '../runs/ownAgent.js'
import type { Answer, FileChange, Question } from './tool.js'

const SCHEME = 'adlc-change'
const ALLOW = 'Allow'
const REJECT = 'Reject'
const RUN = 'Run'
const ALWAYS = 'Run, and do not ask again for this command'
/** Longer than this, nobody reads it in a dialog. */
const DETAIL_MAX = 1_500

/** The texts before and after a change, for the diff. They are in no file yet. */
class Texts implements vscode.TextDocumentContentProvider {
  private readonly texts = new Map<string, string>()
  private next = 0

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.texts.get(uri.query) ?? ''
  }

  /** The path gives the editor its language. */
  add(path: string, text: string): vscode.Uri {
    const id = String(this.next++)
    this.texts.set(id, text)
    return vscode.Uri.from({ scheme: SCHEME, path: `/${path}`, query: id })
  }

  forget(uris: readonly vscode.Uri[]): void {
    for (const { query } of uris) this.texts.delete(query)
  }
}

/** Settles with the answer of the person, or with nothing when the work stops. */
const orStopped = <T>(answer: Thenable<T>, signal: AbortSignal): Promise<T | undefined> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) return resolve(undefined)
    const stop = () => resolve(undefined)
    signal.addEventListener('abort', stop, { once: true })
    answer.then(resolve, reject)
  })

export function registerAgentUi(): { ui: OwnAgentUi; disposables: vscode.Disposable[] } {
  const texts = new Texts()
  let channel: vscode.OutputChannel | undefined

  async function showChange(title: string, files: readonly FileChange[]): Promise<vscode.Uri[]> {
    const sides = files.map(({ path, before, after }) => ({
      path,
      before: texts.add(path, before ?? ''),
      after: texts.add(path, after ?? ''),
    }))
    const [first] = sides
    if (sides.length === 1) {
      await vscode.commands.executeCommand('vscode.diff', first!.before, first!.after, title, { preview: true })
    } else {
      const list = sides.map(({ before, after }) => [after, before, after])
      await vscode.commands.executeCommand('vscode.changes', title, list)
    }
    return sides.flatMap(({ before, after }) => [before, after])
  }

  async function askFiles({ title, files }: Extract<Question, { kind: 'files' }>, signal: AbortSignal) {
    const shown = await showChange(title, files)
    try {
      // Not a dialog, because a dialog would cover the diff.
      const message = `${title} The change is open in the editor.`
      return answerOf(await orStopped(vscode.window.showInformationMessage(message, ALLOW, REJECT), signal), ALLOW)
    } finally {
      await closeDiffs(shown)
      texts.forget(shown)
    }
  }

  async function askOther({ title, detail }: Extract<Question, { kind: 'other' }>, signal: AbortSignal) {
    if (detail.length <= DETAIL_MAX) {
      const asked = vscode.window.showWarningMessage(title, { modal: true, detail }, ALLOW)
      return answerOf(await orStopped(asked, signal), ALLOW)
    }
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content: detail }))
    const asked = vscode.window.showWarningMessage(`${title} All of it is open in the editor.`, ALLOW, REJECT)
    return answerOf(await orStopped(asked, signal), ALLOW)
  }

  async function askCommand(
    { title, command, folder, note }: Extract<Question, { kind: 'command' }>,
    signal: AbortSignal,
  ): Promise<Answer> {
    const detail = [command, folder && `In the folder ${folder}.`, note, 'It runs on this computer, with your rights.']
    const options = { modal: true, detail: detail.filter(Boolean).join('\n\n') }
    const choice = await orStopped(vscode.window.showWarningMessage(title, options, RUN, ALWAYS), signal)
    return choice === ALWAYS ? { yes: true, always: true } : answerOf(choice, RUN)
  }

  const ui: OwnAgentUi = {
    approve: (question, signal) => {
      if (question.kind === 'files') return askFiles(question, signal)
      return question.kind === 'command' ? askCommand(question, signal) : askOther(question, signal)
    },
    atWork: (title, work) => {
      const options = { location: vscode.ProgressLocation.Notification, title, cancellable: true }
      return Promise.resolve(
        vscode.window.withProgress(options, async (_progress, token) => {
          const stop = new AbortController()
          const cancelled = token.onCancellationRequested(() => stop.abort())
          try {
            return await work(stop.signal)
          } finally {
            cancelled.dispose()
          }
        }),
      )
    },
    log: (text) => (channel ??= vscode.window.createOutputChannel(`${PLATFORM_NAME} Agent`)).append(text),
  }
  return {
    ui,
    disposables: [
      vscode.workspace.registerTextDocumentContentProvider(SCHEME, texts),
      { dispose: () => channel?.dispose() },
    ],
  }
}

const answerOf = (choice: string | undefined, yes: string): Answer => (choice === yes ? { yes: true } : { yes: false })

/** The diff of an answered question helps nobody any more. */
async function closeDiffs(uris: readonly vscode.Uri[]): Promise<void> {
  const shown = new Set(uris.map(String))
  const tabs = vscode.window.tabGroups.all
    .flatMap(({ tabs }) => tabs)
    .filter(({ input }) => input instanceof vscode.TabInputTextDiff && shown.has(String(input.modified)))
  if (tabs.length > 0) await vscode.window.tabGroups.close(tabs, true)
}
