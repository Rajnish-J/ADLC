// Stands in for the `vscode` module, which exists only inside VS Code. It has only what the extension uses, and
// vitest.config.ts puts it in place.
import { mkdir, readFile as readRealFile, rename, rm, writeFile as writeRealFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import picomatch from 'picomatch'
import { vi } from 'vitest'
import { encode, type Encoding } from '../agent/text.js'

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
  scheme: string
  fsPath: string
  toString(): string
}
const fileUri = (path: string): FakeUri => ({
  path,
  scheme: 'file',
  fsPath: path.replace(/^\/(?=[A-Za-z]:)/, ''),
  toString: () => `file://${path}`,
})
export const Uri = {
  parse: (value: string) => {
    const { protocol, pathname, search } = new URL(value)
    return { scheme: protocol.slice(0, -1), path: pathname, query: search.slice(1), toString: () => value }
  },
  file: (fsPath: string) => ({ ...fileUri(fsPath.replaceAll('\\', '/').replace(/^(?!\/)/, '/')), fsPath }),
  from: ({ scheme, path, query = '' }: { scheme: string; path: string; query?: string }) => ({
    ...{ scheme, path, query, fsPath: path },
    toString: () => `${scheme}:${path}?${query}`,
  }),
  joinPath: (base: FakeUri, ...parts: string[]) => fileUri([base.path, ...parts].join('/')),
}
export const env = {
  openExternal: vi.fn<(uri: { toString(): string }) => Promise<boolean>>(async () => true),
  uriScheme: 'vscode',
  /** As VS Code does for a link to an extension: it adds the number of the window. */
  asExternalUri: async (uri: { toString(): string }) => Uri.parse(`${uri.toString()}?windowId=3`),
  clipboard: { writeText: vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined) },
}

type Run = (...args: never[]) => unknown
const registered = new Map<string, Run>()
interface ContentProvider {
  provideTextDocumentContent(uri: FakeUri): string
}
/** By their scheme. */
const contentProviders = new Map<string, ContentProvider>()
/** What VS Code itself and other extensions bring. */
export const otherCommands = new Map<string, Run>([['setContext', () => {}]])
/** What the editor shows as a change, as one text: `title: path: before => after`. */
export const shownDiffs: string[] = []
const textAt = (uri: FakeUri) => contentProviders.get(uri.scheme)!.provideTextDocumentContent(uri)
const diffText = (before: FakeUri, after: FakeUri) => `${after.path}: ${textAt(before)} => ${textAt(after)}`
for (const [id, run] of Object.entries({
  'vscode.diff': (before: FakeUri, after: FakeUri, title: string) => {
    shownDiffs.push(`${title}: ${diffText(before, after)}`)
  },
  'vscode.changes': (title: string, files: [FakeUri, FakeUri, FakeUri][]) => {
    shownDiffs.push(`${title}: ${files.map(([, before, after]) => diffText(before, after)).join(', ')}`)
  },
})) {
  otherCommands.set(id, run as Run)
}
export const commands = {
  registerCommand: (id: string, run: Run) => {
    registered.set(id, run)
    return { dispose: () => void registered.delete(id) }
  },
  executeCommand: async (id: string, ...args: unknown[]) => {
    const run = registered.get(id) ?? otherCommands.get(id)
    if (!run) throw new Error(`command '${id}' not found`)
    return run(...(args as never[]))
  },
}

const fakeStatusBarItem = () => ({
  name: '',
  text: '',
  tooltip: undefined as string | undefined,
  command: undefined as string | undefined,
  backgroundColor: undefined as ThemeColor | undefined,
  show: vi.fn(),
  hide: vi.fn(),
  dispose: vi.fn(),
})
/** The one that shows the connection. */
export const statusBarItem = fakeStatusBarItem()
/** The one that shows a benchmark. */
export const benchmarkItem = fakeStatusBarItem()
/** The one that shows the services of the project. */
export const environmentItem = fakeStatusBarItem()
/** The one that says that a run is recorded. */
export const recordingItem = fakeStatusBarItem()

/** By the id of their view. */
export const treeProviders = new Map<string, unknown>()

const windowState = new Emitter<{ focused: boolean }>()
/** Tells the extension that the window got or lost the focus. */
export const setFocused = (focused: boolean) => {
  window.state.focused = focused
  windowState.fire({ focused })
}

export interface InputBox {
  title?: string
  value?: string
  password?: boolean
  validateInput?: (value: string) => string | undefined
}

// Undefined is what VS Code gives when the person closes the box or the message.
type Ask<Args extends unknown[]> = (...args: Args) => Promise<string | undefined>
type MessageOptions = { modal: boolean; detail: string }
const message = () => vi.fn<Ask<[message: string, ...rest: (string | MessageOptions)[]]>>().mockResolvedValue(undefined)
export interface PickItem {
  label: string
  description?: string
}

interface UriHandler {
  handleUri(uri: ReturnType<typeof Uri.parse>): unknown
}
let uriHandler: UriHandler | undefined
/** Opens a `vscode://` link to this extension. */
export const openLink = async (link: string) => uriHandler?.handleUri(Uri.parse(link))

/** What the extension shows of the output of commands. */
export const outputChannel = {
  text: '',
  clear: () => void (outputChannel.text = ''),
  append: (text: string) => void (outputChannel.text += text),
  show: vi.fn(),
  dispose: () => {},
}
/** What the person makes of a text that the extension opens in an editor. */
export const editor = { write: (text: string) => text }

const cancelled = new Emitter<void>()
/** Presses Cancel in the notices that are open. */
export const cancelProgress = () => cancelled.fire()

export class TabInputTextDiff {
  constructor(
    readonly original: FakeUri,
    readonly modified: FakeUri,
  ) {}
}

export const window = {
  tabGroups: { all: [] as { tabs: { input: unknown }[] }[], close: vi.fn(async () => true) },
  state: { focused: true },
  registerUriHandler: (handler: UriHandler) => {
    uriHandler = handler
    return { dispose: () => void (uriHandler = undefined) }
  },
  createStatusBarItem: (id: string) =>
    id === 'adlc.recording'
      ? recordingItem
      : id === 'adlc.environment'
        ? environmentItem
        : id === 'adlc.benchmark'
          ? benchmarkItem
          : statusBarItem,
  createOutputChannel: () => outputChannel,
  showTextDocument: vi.fn<(document: { getText(): string }, options?: object) => Promise<void>>(async () => {}),
  onDidChangeWindowState: windowState.event,
  withProgress: <T>(...[, task]: [options: unknown, task: (progress: object, token: object) => Promise<T>]) =>
    task({ report: () => {} }, { onCancellationRequested: cancelled.event }),
  showInputBox: vi.fn<Ask<[options: InputBox]>>().mockResolvedValue(undefined),
  showInformationMessage: message(),
  showWarningMessage: message(),
  showQuickPick: vi
    .fn<(items: PickItem[], options: { placeHolder: string }) => Promise<PickItem | undefined>>()
    .mockResolvedValue(undefined),
  showOpenDialog: vi.fn<(options: object) => Promise<FakeUri[] | undefined>>().mockResolvedValue(undefined),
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

/** The settings of VS Code on this computer. */
export const configuration = new Map<string, unknown>()
const trusted = new Emitter<void>()
export const workspace = {
  isTrusted: true,
  getConfiguration: (section: string) => ({
    get: (key: string, fallback: unknown) => configuration.get(`${section}.${key}`) ?? fallback,
  }),
  onDidGrantWorkspaceTrust: trusted.event,
  registerTextDocumentContentProvider: (scheme: string, provider: ContentProvider) => {
    contentProviders.set(scheme, provider)
    return { dispose: () => void contentProviders.delete(scheme) }
  },
  workspaceFolders: undefined as FakeFolder[] | undefined,
  onDidChangeWorkspaceFolders: foldersChanged.event,
  openTextDocument: async (what: { content: string } | FakeUri, options?: { encoding?: string }) => {
    if ('content' in what) return { getText: () => editor.write(what.content) }
    if (contentProviders.has(what.scheme)) return { uri: what, getText: () => textAt(what) }
    return openDocument(what.fsPath, options?.encoding)
  },
  /** The open editors, with a real file behind each. */
  textDocuments: [] as FakeDocument[],
  applyEdit: vi.fn(async (edit: WorkspaceEdit) => {
    for (const step of edit.steps) await step()
    return true
  }),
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
    writeFile: (uri: FakeUri, bytes: Uint8Array) => writeRealFile(uri.fsPath, bytes),
  },
}

const DECODERS: Record<string, string> = { utf16le: 'utf-16le', utf16be: 'utf-16be', windows1252: 'windows-1252' }
/** A file in an editor. As in VS Code, one line end counts for all of its lines. */
export class FakeDocument {
  isDirty = false
  readonly uri: FakeUri
  constructor(
    readonly fsPath: string,
    private text: string,
    readonly encoding: string,
  ) {
    this.uri = Uri.file(fsPath)
  }
  getText = () => this.text
  positionAt = (at: number) => at
  /** What the person types, or an edit. */
  change(text: string): void {
    this.text = text
    this.isDirty = true
  }
  async save(): Promise<boolean> {
    const bytes = encode({ text: editor.write(this.text), encoding: this.encoding as Encoding })
    await writeRealFile(this.fsPath, bytes!)
    this.isDirty = false
    return true
  }
}
/** Opens a file that is really on this computer. */
export async function openDocument(fsPath: string, encoding = 'utf8'): Promise<FakeDocument> {
  const open = workspace.textDocuments.find(({ uri }) => uri.path === Uri.file(fsPath).path)
  if (open) return open
  const text = new TextDecoder(DECODERS[encoding] ?? 'utf-8').decode(await readRealFile(fsPath))
  const document = new FakeDocument(fsPath, text, encoding)
  workspace.textDocuments.push(document)
  return document
}
export class WorkspaceEdit {
  readonly steps: (() => Promise<void>)[] = []
  get size() {
    return this.steps.length
  }
  replace(uri: FakeUri, { startLine: from, startCharacter: to }: Range, text: string): void {
    this.steps.push(async () => {
      const document = await openDocument(uri.fsPath)
      document.change(document.getText().slice(0, from) + text + document.getText().slice(to))
    })
  }
  createFile(uri: FakeUri, { contents }: { contents: Uint8Array }): void {
    this.steps.push(async () => {
      await mkdir(dirname(uri.fsPath), { recursive: true })
      await writeRealFile(uri.fsPath, contents, { flag: 'wx' })
    })
  }
  deleteFile(uri: FakeUri): void {
    this.steps.push(() => rm(uri.fsPath))
  }
  renameFile(from: FakeUri, to: FakeUri): void {
    this.steps.push(async () => {
      await mkdir(dirname(to.fsPath), { recursive: true })
      await rename(from.fsPath, to.fsPath)
    })
  }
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
/** Opens a folder that is really on this computer. The extension's own files are read and written there. */
export function openRealFolder(name: string, fsPath: string): void {
  workspace.workspaceFolders = [{ name, uri: fileUri(fsPath.replaceAll('\\', '/').replace(/^(?!\/)/, '/')) }]
  foldersChanged.fire()
}
export function trustWorkspace(): void {
  workspace.isTrusted = true
  trusted.fire()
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
  id?: string
  contextValue?: string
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
/** The ids of the other extensions that are there. */
export const installed = new Set<string>()
const extensionsChanged = new Emitter<void>()
export function installExtension(id: string): void {
  installed.add(id)
  extensionsChanged.fire()
}
export const extensions = {
  onDidChange: extensionsChanged.event,
  getExtension: (id: string) => {
    if (id !== 'vscode.git') return installed.has(id) ? { id } : undefined
    if (git.branch === null) return undefined
    return {
      activate: async () => ({
        getAPI: () => ({
          git: { path: 'git' },
          getRepository: () => ({ state: { HEAD: { name: git.branch } } }),
        }),
      }),
    }
  },
}

// Agents and chat

export class McpHttpServerDefinition {
  constructor(
    readonly label: string,
    readonly uri: { toString(): string },
    readonly headers: Record<string, string> = {},
    readonly version?: string,
  ) {}
}
export interface McpProvider {
  onDidChangeMcpServerDefinitions: (listener: () => void) => { dispose(): void }
  provideMcpServerDefinitions(): McpHttpServerDefinition[]
}
/** By their id. */
export const mcpProviders = new Map<string, McpProvider>()
export const lm = {
  registerMcpServerDefinitionProvider: (id: string, provider: McpProvider) => {
    mcpProviders.set(id, provider)
    return { dispose: () => void mcpProviders.delete(id) }
  },
}

type ChatHandler = (request: unknown, context: unknown, stream: unknown, token: unknown) => Promise<unknown>
/** By their id. */
export const chatParticipants = new Map<string, ChatHandler>()
export const chat = {
  createChatParticipant: (id: string, handler: ChatHandler) => {
    chatParticipants.set(id, handler)
    return { iconPath: undefined as unknown, dispose: () => void chatParticipants.delete(id) }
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
export function fakeContext(
  secrets = new FakeSecrets(),
  shared?: Map<string, unknown>,
  storage = join(tmpdir(), 'adlc-extension-storage'),
) {
  const state = new Map<string, unknown>()
  const mementoOf = (state: Map<string, unknown>) => ({
    get: (key: string, fallback?: unknown) => (state.has(key) ? state.get(key) : fallback),
    // As VS Code does: undefined removes the key.
    update: async (key: string, value: unknown) =>
      void (value === undefined ? state.delete(key) : state.set(key, value)),
  })
  const memento = mementoOf(state)
  return {
    secrets,
    subscriptions: [] as { dispose(): unknown }[],
    /** That of every window, when a test has more than one. */
    globalState: shared ? mementoOf(shared) : memento,
    globalStorageUri: { fsPath: storage },
    extensionPath: storage,
    workspaceState: memento,
    /** Everything the extension kept outside secret storage. */
    savedState: state,
  }
}
