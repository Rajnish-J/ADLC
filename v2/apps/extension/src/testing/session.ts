// The extension as it runs in a window that is signed in, with a real folder open.
import type { ExtensionContext } from 'vscode'
import { vi } from 'vitest'
import { activate, deactivate } from '../extension.js'
import { tempFolder } from './folder.js'
import { ME, startPlatform, storyWith, TOKEN, WEB_URL } from './platform.js'
import * as vscode from './vscode.js'

const { window } = vscode
type Message = [message: string, ...rest: unknown[]]

/** @param extensionPath Where the files of the extension are, for a test that needs its templates. */
export async function openWindow(extensionPath?: string) {
  const platform = await startPlatform()
  const folder = await tempFolder()
  const storage = await tempFolder()
  platform.stories = [storyWith(12, 'Fix the *login*', { assignee: ME.user })]
  vscode.installed.clear()
  vscode.installed.add('anthropic.claude-code').add('GitHub.copilot-chat')
  vscode.workspace.isTrusted = true
  vscode.openRealFolder('shop', folder.root)
  vscode.setFocused(true)
  /** What the person answers to a message that holds the text. Undefined closes it. */
  const replies: { text: string; answer: string | undefined }[] = []
  /** Everything the person was shown. */
  const shown: Message[] = []
  const show = async (...message: Message) => {
    shown.push(message)
    const at = replies.findIndex(({ text }) => message[0].includes(text))
    return at < 0 ? undefined : replies.splice(at, 1)[0]!.answer
  }
  for (const dialog of [window.showInformationMessage, window.showWarningMessage, window.showErrorMessage]) {
    dialog.mockReset().mockImplementation(show as never)
  }
  /** The first messages of the harnesses, in the order they were opened. */
  const opened: { harness: string; prompt: string }[] = []
  const open = (harness: string) => (prompt: string) => void opened.push({ harness, prompt })
  vscode.otherCommands.set('claude-vscode.primaryEditor.open', (_session: undefined, prompt: string) =>
    open('claude-code')(prompt),
  )
  vscode.otherCommands.set('workbench.action.chat.newChat', () => {})
  vscode.otherCommands.set('workbench.action.chat.open', ({ query }: { query: string }) => open('copilot')(query))

  const secrets = new vscode.FakeSecrets()
  secrets.values.set('adlc.credentials', JSON.stringify({ url: platform.url, webUrl: WEB_URL, token: TOKEN }))
  let shared: Map<string, unknown> | undefined
  const newContext = () => ({
    ...vscode.fakeContext(secrets, shared, storage.root),
    extensionPath: extensionPath ?? storage.root,
  })
  let context = newContext()
  const start = () => void activate(context as unknown as ExtensionContext)
  const stop = async () => {
    await deactivate()
    for (const item of context.subscriptions.splice(0)) item.dispose()
  }
  return {
    platform,
    folder,
    /** What every window of this computer shares. */
    storage,
    replies,
    shown,
    opened,
    start,
    get context() {
      return context
    },
    reply: (text: string, answer: string | undefined) => void replies.push({ text, answer }),
    says: (text: string) =>
      vi.waitFor(() => {
        if (!shown.some(([message]) => message.includes(text))) {
          throw new Error(`Nobody said "${text}". Said: ${JSON.stringify(shown.map(([message]) => message))}`)
        }
      }),
    /** Closes the window and opens another folder in it. What belongs to the computer stays, and the rest does not. */
    reopenIn: async (path: string, ofComputer: Map<string, unknown>) => {
      await stop()
      shared = ofComputer
      context = newContext()
      vscode.openRealFolder('work', path)
      start()
    },
    /** Closes the window and opens it again. */
    restart: async () => {
      await stop()
      const { savedState } = context
      context = newContext()
      for (const [key, value] of savedState) context.savedState.set(key, value)
      start()
    },
    close: async () => {
      await stop()
      vscode.openFolders()
      vscode.configuration.clear()
      for (const id of vscode.otherCommands.keys()) {
        if (!['setContext', 'vscode.diff', 'vscode.changes'].includes(id)) vscode.otherCommands.delete(id)
      }
      vi.clearAllMocks()
      window.showQuickPick.mockReset().mockResolvedValue(undefined)
      window.showInputBox.mockReset().mockResolvedValue(undefined)
      await platform.close()
      await folder.remove()
      await storage.remove()
    },
  }
}
