// Stands in for the `vscode` module, which exists only inside VS Code. It has only what the extension uses, and
// vitest.config.ts puts it in place.
import picomatch from 'picomatch'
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
  dispose(): void {
    this.listeners.clear()
  }
}
export { Emitter as EventEmitter }

export const StatusBarAlignment = { Left: 1, Right: 2 }
export const ProgressLocation = { Notification: 15 }
export class ThemeColor {
  constructor(readonly id: string) {}
}
export interface FakeUri {
  path: string
  toString(): string
}
const fileUri = (path: string): FakeUri => ({ path, toString: () => `file://${path}` })
export const Uri = {
  parse: (value: string) => ({ toString: () => value }),
  file: fileUri,
  joinPath: (base: FakeUri, ...parts: string[]) => fileUri([base.path, ...parts].join('/')),
}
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

/** By the id of their view. */
export const treeProviders = new Map<string, unknown>()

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
export interface PickItem {
  label: string
  description?: string
}

export const window = {
  createStatusBarItem: () => statusBarItem,
  onDidChangeWindowState: windowState.event,
  withProgress: <T>(...[, task]: [options: unknown, task: () => Promise<T>]) => task(),
  showInputBox: vi.fn<Ask<[options: InputBox]>>().mockResolvedValue(undefined),
  showInformationMessage: message(),
  showWarningMessage: vi
    .fn<Ask<[message: string, ...rest: (string | { modal: boolean; detail: string })[]]>>()
    .mockResolvedValue(undefined),
  showQuickPick: vi
    .fn<(items: PickItem[], options: { placeHolder: string }) => Promise<PickItem | undefined>>()
    .mockResolvedValue(undefined),
  registerTreeDataProvider: (id: string, provider: unknown) => {
    treeProviders.set(id, provider)
    return { dispose: () => void treeProviders.delete(id) }
  },
  showErrorMessage: message(),
}

// Files

export interface FakeFolder {
  name: string
  uri: FakeUri
}
/** Where the open folders are. */
export const WORK = '/C:/work'
/** By their full path. */
const disk = new Map<string, Uint8Array>()
const foldersChanged = new Emitter<void>()
type Change = 'created' | 'changed' | 'deleted'
const fileChanged = new Emitter<{ change: Change; uri: FakeUri }>()

export class RelativePattern {
  constructor(
    readonly folder: FakeFolder,
    readonly pattern: string,
  ) {}
}
function matcher({ folder, pattern }: RelativePattern) {
  // In braces, picomatch does not let `**/` stand for no folder. VS Code does.
  const matches = picomatch(pattern.replace(/^\{|\}$/g, '').split(','), { dot: true })
  const root = `${folder.uri.path}/`.toLowerCase()
  return (path: string) => path.toLowerCase().startsWith(root) && matches(path.slice(root.length))
}
const existing = ({ path }: FakeUri): Uint8Array => {
  const bytes = disk.get(path)
  if (!bytes) throw new Error(`${path} does not exist`)
  return bytes
}

export const workspace = {
  workspaceFolders: undefined as FakeFolder[] | undefined,
  onDidChangeWorkspaceFolders: foldersChanged.event,
  findFiles: vi.fn(async (include: RelativePattern, exclude: string) => {
    const isWanted = matcher(include)
    const isExcluded = matcher(new RelativePattern(include.folder, exclude))
    return [...disk.keys()].filter((path) => isWanted(path) && !isExcluded(path)).map(fileUri)
  }),
  createFileSystemWatcher: (pattern: RelativePattern, ignoreCreated = false, ignoreChanged = false) => {
    const matches = matcher(pattern)
    const subscriptions: { dispose(): void }[] = []
    const on = (wanted: Change, isIgnored: boolean) => (listener: Listener<FakeUri>) => {
      const subscription = fileChanged.event(({ change, uri }) => {
        if (change === wanted && !isIgnored && matches(uri.path)) listener(uri)
      })
      subscriptions.push(subscription)
      return subscription
    }
    return {
      onDidCreate: on('created', ignoreCreated),
      onDidChange: on('changed', ignoreChanged),
      onDidDelete: on('deleted', false),
      dispose: () => subscriptions.forEach((subscription) => subscription.dispose()),
    }
  },
  fs: {
    stat: async (uri: FakeUri) => ({ size: existing(uri).byteLength }),
    readFile: vi.fn(async (uri: FakeUri) => existing(uri)),
  },
}

/** Opens folders with these files, by path in the folder. Without an argument, closes them all. */
export function openFolders(folders: Record<string, Record<string, string | Uint8Array>> = {}): FakeFolder[] {
  disk.clear()
  const opened = Object.entries(folders).map(([name, files]) => {
    for (const [path, content] of Object.entries(files)) disk.set(`${WORK}/${name}/${path}`, toBytes(content))
    return { name, uri: fileUri(`${WORK}/${name}`) }
  })
  workspace.workspaceFolders = opened.length > 0 ? opened : undefined
  foldersChanged.fire()
  return opened
}
const toBytes = (content: string | Uint8Array) =>
  typeof content === 'string' ? new TextEncoder().encode(content) : content

/** Changes a file of an open folder. Null deletes it, or a folder with everything in it, which causes one event. */
export function writeFile(path: string, content: string | Uint8Array | null): void {
  const full = `${WORK}/${path}`
  const isNew = !disk.has(full)
  if (content !== null) disk.set(full, toBytes(content))
  else for (const file of [...disk.keys()]) if (file === full || file.startsWith(`${full}/`)) disk.delete(file)
  // As on Windows, where watchers write the drive in lowercase and folders do not.
  const uri = fileUri(full.replace('/C:', '/c:'))
  fileChanged.fire({ change: content === null ? 'deleted' : isNew ? 'created' : 'changed', uri })
}

// Problems

export const DiagnosticSeverity = { Error: 0, Warning: 1, Information: 2, Hint: 3 }
export class Range {
  constructor(
    readonly startLine: number,
    readonly startCharacter: number,
    readonly endLine: number,
    readonly endCharacter: number,
  ) {}
}
export class Diagnostic {
  source = ''
  constructor(
    readonly range: Range,
    readonly message: string,
    readonly severity: number,
  ) {}
}
/** What the Problems panel shows, by full path. */
export const problems = new Map<string, Diagnostic[]>()
export const languages = {
  createDiagnosticCollection: () => ({
    clear: () => problems.clear(),
    set: (uri: FakeUri, diagnostics: Diagnostic[]) => void problems.set(uri.path, diagnostics),
    dispose: () => problems.clear(),
  }),
}

// Trees

export const TreeItemCollapsibleState = { None: 0, Collapsed: 1, Expanded: 2 }
export class ThemeIcon {
  constructor(
    readonly id: string,
    readonly color?: ThemeColor,
  ) {}
}
export class TreeItem {
  description?: string
  tooltip?: string
  iconPath?: ThemeIcon
  command?: { command: string; arguments: unknown[] }
  constructor(
    readonly label: string,
    readonly collapsibleState: number,
  ) {}
}

/** The branch the Git extension reports. Null: there is no Git extension. */
export const git = { branch: 'main' as string | undefined | null }
export const extensions = {
  getExtension: () =>
    git.branch === null
      ? undefined
      : {
          activate: async () => ({
            getAPI: () => ({ getRepository: () => ({ state: { HEAD: { name: git.branch } } }) }),
          }),
        },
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
  const memento = {
    get: (key: string, fallback?: unknown) => (state.has(key) ? state.get(key) : fallback),
    update: async (key: string, value: unknown) => void state.set(key, value),
  }
  return {
    secrets,
    subscriptions: [] as { dispose(): unknown }[],
    globalState: memento,
    workspaceState: memento,
    /** Everything the extension kept outside secret storage. */
    savedState: state,
  }
}
