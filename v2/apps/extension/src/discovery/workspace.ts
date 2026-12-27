// Finds the files of a workspace folder that define agents and skills. They are only read and parsed, never executed.
import { REPO_MAX_FILE_BYTES } from '@adlc/contracts'
import { adapterFor, ADAPTERS, inspect, type Found, type SourceFile, type SourceKind } from '@adlc/core/discovery'
import * as vscode from 'vscode'

/** A file that cannot be used at all, and why. */
export interface UnreadableFile {
  path: string
  sourceKind: SourceKind
  issue: string
}

export interface FolderScan {
  folder: vscode.WorkspaceFolder
  found: Found[]
  /** Sorted by path. */
  unreadable: UnreadableFile[]
}

export const DEFINITION_GLOB = `{${ADAPTERS.flatMap(({ globs }) => globs).join(',')}}`
/** Copies of definitions that belong to something else: packages, build output, and the worktrees Claude Code makes. */
const EXCLUDE = '{**/node_modules/**,**/.git/**,**/.venv/**,**/dist/**,**/.claude/worktrees/**}'

// The same rules as the platform's own import from GitHub (apps/api/src/repos/sync.ts).
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/**
 * Path in the folder, with `/` between its parts. By length, because on Windows VS Code writes the drive of a folder
 * and of the files in it differently: /C: and /c:.
 */
export const pathIn = (folder: vscode.WorkspaceFolder, uri: vscode.Uri) =>
  uri.path.slice(folder.uri.path.replace(/\/$/, '').length + 1)

async function readText(uri: vscode.Uri): Promise<{ content: string } | { issue: string }> {
  let bytes: Uint8Array
  try {
    if ((await vscode.workspace.fs.stat(uri)).size > REPO_MAX_FILE_BYTES) return { issue: 'The file is over 1 MiB.' }
    bytes = await vscode.workspace.fs.readFile(uri)
  } catch {
    return { issue: 'The file could not be opened.' }
  }
  if (bytes.includes(0)) return { issue: 'The file is not text.' }
  try {
    return { content: utf8.decode(bytes) }
  } catch {
    return { issue: 'The file is not UTF-8 text.' }
  }
}

export async function scanFolder(folder: vscode.WorkspaceFolder): Promise<FolderScan> {
  const uris = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, DEFINITION_GLOB), EXCLUDE)
  const files: SourceFile[] = []
  const unreadable: UnreadableFile[] = []
  await Promise.all(
    uris.map(async (uri) => {
      const path = pathIn(folder, uri)
      const adapter = adapterFor(path)
      if (!adapter) return
      const text = await readText(uri)
      if ('content' in text) files.push({ path, content: text.content })
      else unreadable.push({ path, sourceKind: adapter.kind, issue: text.issue })
    }),
  )
  const { found, skipped } = inspect(files)
  for (const { sourcePath, sourceKind, issues } of skipped) {
    unreadable.push({ path: sourcePath, sourceKind, issue: issues[0] ?? 'The file could not be read.' })
  }
  return { folder, found, unreadable: unreadable.sort((a, b) => (a.path < b.path ? -1 : 1)) }
}
