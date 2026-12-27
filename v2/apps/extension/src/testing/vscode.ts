// Stands in for the `vscode` module, which exists only inside VS Code. It has only what the extension uses, and
// vitest.config.ts puts it in place.
import { vi } from 'vitest'

type Listener<T> = (event: T) => void

class Emitter<T> {
  private readonly listeners = new Set<Listener<T>>()
  readonly event = (listener: Listener<T>) => {
    this.listeners.add(listener)
    return { dispose: () => void this.listeners.delete(listener) }
  }
  fire(event: T): void {
    for (const listener of [...this.listeners]) listener(event)
  }
}

export const StatusBarAlignment = { Left: 1, Right: 2 }
export const ProgressLocation = { Notification: 15 }
export class ThemeColor {
  constructor(readonly id: string) {}
}
export const Uri = { parse: (value: string) => ({ toString: () => value }) }
export const env = { openExternal: vi.fn(async () => true) }

const registered = new Map<string, () => unknown>()
export const commands = {
  registerCommand: (id: string, run: () => unknown) => {
    registered.set(id, run)
    return { dispose: () => void registered.delete(id) }
  },
  executeCommand: async (id: string) => {
    const run = registered.get(id)
    if (!run) throw new Error(`command '${id}' not found`)
    return run()
  },
}

export const statusBarItem = {
  name: '',
  text: '',
  tooltip: undefined as string | undefined,
  command: undefined as string | undefined,
  backgroundColor: undefined as ThemeColor | undefined,
  show: vi.fn(),
  dispose: vi.fn(),
}

const windowState = new Emitter<{ focused: boolean }>()
/** Tells the extension that the window got or lost the focus. */
export const setFocused = (focused: boolean) => windowState.fire({ focused })

export interface InputBox {
  title?: string
  value?: string
  password?: boolean
  validateInput?: (value: string) => string | undefined
}

// Undefined is what VS Code gives when the person closes the box or the message.
type Ask<Args extends unknown[]> = (...args: Args) => Promise<string | undefined>
const message = () => vi.fn<Ask<[message: string, ...items: string[]]>>().mockResolvedValue(undefined)

export const window = {
  createStatusBarItem: () => statusBarItem,
  onDidChangeWindowState: windowState.event,
  withProgress: <T>(...[, task]: [options: unknown, task: () => Promise<T>]) => task(),
  showInputBox: vi.fn<Ask<[options: InputBox]>>().mockResolvedValue(undefined),
  showInformationMessage: message(),
  showWarningMessage: message(),
  showErrorMessage: message(),
}

export const registeredCommands = () => [...registered.keys()]

/** Secret storage as every window of one VS Code shares it. */
export class FakeSecrets {
  readonly values = new Map<string, string>()
  private readonly changes = new Emitter<{ key: string }>()
  readonly onDidChange = this.changes.event
  async get(key: string) {
    return this.values.get(key)
  }
  async store(key: string, value: string) {
    this.values.set(key, value)
    this.changes.fire({ key })
  }
  async delete(key: string) {
    this.values.delete(key)
    this.changes.fire({ key })
  }
}

/** The parts of an ExtensionContext the extension uses. */
export function fakeContext(secrets = new FakeSecrets()) {
  const state = new Map<string, unknown>()
  return {
    secrets,
    subscriptions: [] as { dispose(): unknown }[],
    globalState: {
      get: (key: string, fallback?: unknown) => (state.has(key) ? state.get(key) : fallback),
      update: async (key: string, value: unknown) => void state.set(key, value),
    },
    /** Everything the extension kept outside secret storage. */
    savedState: state,
  }
}
