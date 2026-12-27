// Keeps what the open folders define up to date: at the start, when a file changes, and when someone asks.
import * as vscode from 'vscode'
import { DEFINITION_GLOB, pathIn, scanFolder, type FolderScan } from './workspace.js'

/** Saving many files, or changing the branch, causes one scan. */
export const SCAN_DELAY_MS = 500

export class Discovery implements vscode.Disposable {
  private current: FolderScan[] = []
  private last: Promise<void> = Promise.resolve()
  private timer: NodeJS.Timeout | undefined
  private watchers: vscode.Disposable[] = []
  private readonly foldersChanged: vscode.Disposable
  private disposed = false

  constructor(private readonly onChange: (scans: readonly FolderScan[]) => void) {
    this.watch()
    this.foldersChanged = vscode.workspace.onDidChangeWorkspaceFolders(() => {
      this.watch()
      this.schedule()
    })
  }

  /** What the last scan found, once every scan that was asked for is done. */
  async scans(): Promise<readonly FolderScan[]> {
    await this.last
    return this.current
  }

  /** Reads the files again. Scans run one after the other, so that an older one never replaces a newer one. */
  async refresh(): Promise<readonly FolderScan[]> {
    clearTimeout(this.timer)
    const scan = this.last.then(() => this.scan())
    this.last = scan.catch(() => {})
    await scan
    return this.current
  }

  /** For when nobody waits for the answer: a failure is shown, and what the scan before found stays. */
  async update(): Promise<void> {
    try {
      await this.refresh()
    } catch {
      void vscode.window.showErrorMessage('The workspace could not be searched for agents and skills.')
    }
  }

  dispose(): void {
    this.disposed = true
    clearTimeout(this.timer)
    this.foldersChanged.dispose()
    this.unwatch()
  }

  private async scan(): Promise<void> {
    if (this.disposed) return
    const folders = vscode.workspace.workspaceFolders ?? []
    const scans = await Promise.all(folders.map(scanFolder))
    if (this.disposed) return
    this.current = scans
    this.onChange(scans)
  }

  private schedule(): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.update(), SCAN_DELAY_MS)
  }

  private watch(): void {
    this.unwatch()
    const schedule = () => this.schedule()
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const files = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, DEFINITION_GLOB))
      files.onDidCreate(schedule)
      files.onDidChange(schedule)
      files.onDidDelete(schedule)
      // When a folder is deleted, VS Code names the folder and not the files in it.
      const deleted = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, '**'), true, true)
      deleted.onDidDelete((uri) => {
        if (this.holdsDefinitions(folder, uri)) this.schedule()
      })
      this.watchers.push(files, deleted)
    }
  }

  private unwatch(): void {
    for (const watcher of this.watchers.splice(0)) watcher.dispose()
  }

  /** Whether the last scan found something below this path. */
  private holdsDefinitions(folder: vscode.WorkspaceFolder, uri: vscode.Uri): boolean {
    const scan = this.current.find((one) => one.folder.uri.toString() === folder.uri.toString())
    if (!scan) return false
    const paths = [
      ...scan.found.flatMap(({ definition, duplicates }) => [definition, ...duplicates].map((one) => one.sourcePath)),
      ...scan.unreadable.map(({ path }) => path),
    ]
    return paths.some((path) => path.startsWith(`${pathIn(folder, uri)}/`))
  }
}
