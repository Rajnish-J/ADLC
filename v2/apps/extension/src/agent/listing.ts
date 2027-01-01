// The files of the open folder that count: without what .gitignore leaves out, without links, and without what the guard
// refuses.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import ignore, { type Ignore } from 'ignore'
import { isOpenPath, type AgentFolder } from './paths.js'

const TIMEOUT_MS = 15_000
const LIST_MAX_BYTES = 128 * 1024 * 1024
/** Without git, a folder is read by hand. More than this is no folder to work in. */
export const FILES_MAX = 200_000
/** Left out without git, also when no .gitignore says so. */
const NEVER = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'venv', '.next'])

function isInRepository(folder: string): boolean {
  for (let at = folder; ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return true
    if (dirname(at) === at) return false
  }
}

const byPath = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Every file by its path from the folder, in order. Some can be gone: git also names what was deleted. */
export async function listFiles(
  { root }: AgentFolder,
  git: () => Promise<string | null>,
  signal: AbortSignal,
): Promise<string[]> {
  const program = isInRepository(root) ? await git() : null
  const known = program ? await fromGit(program, root, signal) : null
  const paths = known ? await withoutLinks(root, known, signal) : await byHand(root, signal)
  return [...new Set(paths)].filter(isOpenPath).sort(byPath)
}

/** Git takes a junction of Windows for a folder, and names the files behind it. */
async function withoutLinks(root: string, paths: string[], signal: AbortSignal): Promise<string[]> {
  const folders = new Map<string, boolean>([['', false]])
  const isBehindLink = async (folder: string): Promise<boolean> => {
    const known = folders.get(folder)
    if (known !== undefined) return known
    signal.throwIfAborted()
    const isLink =
      (await isBehindLink(folderOf(folder))) ||
      (await lstat(join(root, folder)).then(
        (found) => found.isSymbolicLink(),
        () => false,
      ))
    folders.set(folder, isLink)
    return isLink
  }
  const kept: string[] = []
  for (const path of paths) if (!(await isBehindLink(folderOf(path)))) kept.push(path)
  return kept
}
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))

/** Null when git cannot say it. */
function fromGit(git: string, cwd: string, signal: AbortSignal): Promise<string[] | null> {
  // Nothing in the settings of a repository may start a program.
  const args = ['-c', 'core.fsmonitor=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard']
  return new Promise((resolve, reject) => {
    execFile(
      git,
      args,
      { cwd, signal, timeout: TIMEOUT_MS, maxBuffer: LIST_MAX_BYTES, windowsHide: true },
      (error, stdout) => {
        if (signal.aborted) reject(signal.reason as Error)
        else resolve(error ? null : stdout.split('\0').filter(Boolean))
      },
    )
  })
}

/** Reads the folders, with the .gitignore of each. */
async function byHand(root: string, signal: AbortSignal): Promise<string[]> {
  const files: string[] = []
  const visit = async (folder: string, rules: { base: string; matcher: Ignore }[]): Promise<void> => {
    signal.throwIfAborted()
    const entries = await readdir(join(root, folder), { withFileTypes: true }).catch(() => [])
    const own = entries.some((entry) => entry.name === '.gitignore' && entry.isFile())
      ? await readFile(join(root, folder, '.gitignore'), 'utf8').catch(() => '')
      : ''
    const all = own ? [...rules, { base: folder, matcher: ignore().add(own) }] : rules
    for (const entry of entries) {
      if (files.length >= FILES_MAX) return
      const path = folder ? `${folder}/${entry.name}` : entry.name
      const isFolder = entry.isDirectory()
      if (!isFolder && !entry.isFile()) continue
      const isLeftOut = all.reduce((was, { base, matcher }) => {
        const inside = (base ? path.slice(base.length + 1) : path) + (isFolder ? '/' : '')
        const { ignored, unignored } = matcher.test(inside)
        return ignored || (was && !unignored)
      }, false)
      if (isLeftOut || (isFolder && NEVER.has(entry.name))) continue
      if (isFolder) await visit(path, all)
      else files.push(path)
    }
  }
  await visit('', [])
  return files
}
