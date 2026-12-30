// What git knows about a file of the folder, and the list of files it leaves alone on this computer only.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { delimiter, dirname, join, resolve } from 'node:path'
import { RUN_COMMITS_MAX, type ChangedFile, type RunCommit } from '@adlc/contracts'
import { looksSecret } from '@adlc/core'
import { RUNS_FOLDER } from '../mcp/hooks.js'
import { withBlock, withoutBlock } from './block.js'
import type { WorkFolder } from './folder.js'
import { ignoreRunsFolder } from './material.js'

const TIMEOUT_MS = 10_000
/** A large repository with many changes takes longer. */
const STATE_TIMEOUT_MS = 30_000
/** What a command may print. The changes of a large step are longer than the default of 1 MB. */
const OUTPUT_MAX_BYTES = 32 * 1024 * 1024
/** The names of all files of a very large repository. */
const LIST_MAX_BYTES = 256 * 1024 * 1024
const MESSAGE_MAX = 1_000
/** Puts all files of a repository into a new folder. */
const RESTORE_TIMEOUT_MS = 120_000
/** Whoever works here may not have told git a name yet, and the commit is not theirs. */
const SAVED_BY = Object.fromEntries(
  ['AUTHOR', 'COMMITTER'].flatMap((who) => [
    [`GIT_${who}_NAME`, 'ADLC'],
    [`GIT_${who}_EMAIL`, 'adlc@localhost'],
  ]),
)

/** Never a program that the person set up for showing changes. */
const DIFF = ['diff-tree', '-r', '-M', '--relative', '--no-ext-diff', '--no-textconv', '--no-color']

/** The same for the whole repository, wherever the open folder is in it. */
const WHOLE_DIFF = [
  ...['-c', 'core.quotePath=false', '-c', 'diff.relative=false'],
  ...DIFF.filter((option) => option !== '--relative'),
]

const STATUSES: Record<string, ChangedFile['status']> = {
  A: 'added',
  C: 'copied',
  D: 'deleted',
  M: 'modified',
  R: 'renamed',
  T: 'type_changed',
}

/** The code as it is on this computer. Null for what git does not know. */
export interface CodeState {
  commitSha: string | null
  /** The same for the same content of all files, those that are not committed included. Without what git ignores. */
  treeHash: string | null
}

/** A file that differs between two states, anywhere in the repository. */
export interface RepositoryChange {
  /** From the root of the repository. */
  path: string
  /** The earlier path of a renamed file. */
  oldPath: string | null
  /** Stands for the content and the kind of the file. Null for one that is gone. */
  content: string | null
  /** It was not there before, and is no renamed file. */
  isNew: boolean
  /** Git does not take it for text. */
  isBinary: boolean
}

/** The lines that a state has more than another one. */
export interface AddedText {
  /** From the root of the repository. */
  path: string
  /** Lines that follow one another, with the number of the first one. */
  parts: { line: number; text: string }[]
  /** Lines that are gone, with the number of the line that is there now. */
  removed: { line: number; text: string }[]
}

/** Where the folder is in the history. */
export interface Position {
  /** Null when no branch is checked out. */
  branch: string | null
  commitSha: string | null
}

function isInRepository(folder: string): boolean {
  for (let at = resolve(folder); ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return true
    if (dirname(at) === at) return false
  }
}

export class GitFiles {
  /** @param git Gives the path of git, as the Git extension of VS Code found it. Not looked up on PATH. */
  constructor(
    private readonly folder: string,
    private readonly git: () => Promise<string | null>,
  ) {}

  /** Whether a file is in the repository, so that a change of it could be committed. True when that is unknown. */
  async isTracked(path: string): Promise<boolean> {
    if (!isInRepository(this.folder)) return false
    // It fails with 1 for a file it does not know, and otherwise when something is wrong.
    const { code } = await this.run('ls-files', '--error-unmatch', '--', path)
    return code !== 1
  }

  /** Makes git leave these files alone. Not in .gitignore, which everybody shares. */
  async exclude(paths: string[]): Promise<void> {
    const file = await this.excludeFile()
    if (!file) return
    const prefix = await this.run('rev-parse', '--show-prefix')
    if (prefix.code !== 0) return
    const lines = paths.map((path) => `/${prefix.output}${path}`)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, withBlock(await textOf(file), lines))
  }

  async includeAgain(): Promise<void> {
    const file = await this.excludeFile()
    if (!file) return
    const text = await textOf(file)
    const without = withoutBlock(text)
    if (without !== text) await writeFile(file, without)
  }

  /**
   * What the code is now. It changes nothing in the repository: git writes to its own copy of the index, and puts new
   * objects there too.
   * @param scratch A folder of its own. What it holds is needed to compare this state with another.
   */
  async state(scratch: string): Promise<CodeState> {
    if (!isInRepository(this.folder)) return { commitSha: null, treeHash: null }
    const head = await this.run('rev-parse', '--verify', 'HEAD')
    const commitSha = head.code === 0 ? head.output : null
    const own = await this.apart(scratch)
    if (!own) return { commitSha, treeHash: null }
    await mkdir(own.env.GIT_OBJECT_DIRECTORY, { recursive: true })
    return { commitSha, treeHash: await this.treeWith(own.index, own.env) }
  }

  /** The hash of all files as they are now, with an index of its own. Null when git cannot say it. */
  private async treeWith(index: string, env: Record<string, string> & { GIT_INDEX_FILE: string }) {
    // With what git knows already, only files that changed are read. A new repository has no index.
    await copyIndex(index, env.GIT_INDEX_FILE).catch(() => {})
    if (!(await this.showAll(env))) return null
    const added = await this.runWith(env, STATE_TIMEOUT_MS, 'add', '--all', '--', ':/')
    const tree = added.code === 0 ? await this.runWith(env, STATE_TIMEOUT_MS, 'write-tree') : null
    return tree?.code === 0 ? tree.output : null
  }

  /**
   * Makes git look at files that it was told not to look at. A change of one would not be seen otherwise. With a sparse
   * checkout, git itself knows which files are only left out.
   */
  private async showAll(env: Record<string, string>): Promise<boolean> {
    const [files, sparse] = await Promise.all([
      this.start(env, { timeout: STATE_TIMEOUT_MS, maxBytes: LIST_MAX_BYTES }, 'ls-files', '-v', '-z', '--', ':/'),
      this.run('config', '--type=bool', 'core.sparseCheckout'),
    ])
    if (files.code !== 0) return false
    const isSparse = sparse.output === 'true'
    // A small letter is for "assume unchanged", and an S for "skip". Both can be set.
    const hidden = files.raw.split('\0').filter((entry) => (isSparse ? /^[a-z] / : /^(?:[a-z]|S) /).test(entry))
    if (hidden.length === 0) return true
    const paths = hidden.map((entry) => `${entry.slice(2)}\0`).join('')
    const options = { timeout: STATE_TIMEOUT_MS, input: paths }
    for (const flag of ['--no-assume-unchanged', ...(isSparse ? [] : ['--no-skip-worktree'])]) {
      if ((await this.start(env, options, 'update-index', flag, '-z', '--stdin')).code !== 0) return false
    }
    return true
  }

  /** The files anywhere in the repository that differ between two states. Null when git cannot say it. */
  async repositoryChanges(scratch: string, from: string, to: string): Promise<RepositoryChange[] | null> {
    if (from === to) return []
    const env = (await this.apart(scratch))?.env
    if (!env) return null
    const [files, lines] = await Promise.all(
      [['--raw', '--no-abbrev'], ['--numstat']].map((kind) =>
        this.runWith(env, STATE_TIMEOUT_MS, ...WHOLE_DIFF, '-z', ...kind, from, to),
      ),
    )
    return files?.code === 0 && lines?.code === 0 ? repositoryChanges(files.raw, lines.raw) : null
  }

  /**
   * The text that came with the changes, of all files that are still there. Null when git cannot say it, or when it is
   * far too long.
   * @param paths Only these, as text also when git takes them for something else.
   */
  async addedText(scratch: string, from: string, to: string, paths?: readonly string[]): Promise<AddedText[] | null> {
    if (from === to) return []
    const env = (await this.apart(scratch))?.env
    if (!env) return null
    const only = paths ? ['--text', from, to, '--', ...paths.map((path) => `:(top,literal)${path}`)] : [from, to]
    const options = ['--unified=0', '--diff-filter=d', '--src-prefix=a/', '--dst-prefix=b/', ...only]
    const { code, raw } = await this.runWith(env, STATE_TIMEOUT_MS, ...WHOLE_DIFF, '--patch', ...options)
    return code === 0 ? addedText(raw) : null
  }

  /** A file as it is in a state. Null when it is not in it, or is far too long. */
  async textAt(scratch: string, treeHash: string, path: string): Promise<string | null> {
    const env = (await this.apart(scratch))?.env
    if (!env) return null
    const { code, raw } = await this.runWith(env, STATE_TIMEOUT_MS, 'cat-file', 'blob', `${treeHash}:${path}`)
    return code === 0 ? raw : null
  }

  /** Whether git works here. Without it, nobody can say what a run changed. */
  async isReady(): Promise<boolean> {
    if (!isInRepository(this.folder)) return false
    return (await this.run('rev-parse', '--git-dir')).code === 0
  }

  /** What differs between two states of the same scratch folder. Null when git cannot say it. */
  async changesBetween(scratch: string, from: string, to: string): Promise<ChangedFile[] | null> {
    if (from === to) return []
    const env = (await this.apart(scratch))?.env
    if (!env) return null
    const [names, lines] = await Promise.all(
      ['--name-status', '--numstat'].map((kind) => this.runWith(env, STATE_TIMEOUT_MS, ...DIFF, '-z', kind, from, to)),
    )
    if (names?.code !== 0 || lines?.code !== 0) return null
    return changedFiles(names.raw, lines.raw)
  }

  /** The same as text, with the content of the files. Null when git cannot say it, or when it is far too long. */
  async patchBetween(scratch: string, from: string, to: string): Promise<string | null> {
    if (from === to) return ''
    const env = (await this.apart(scratch))?.env
    if (!env) return null
    const found = await this.runWith(env, STATE_TIMEOUT_MS, '-c', 'core.quotePath=false', ...DIFF, '-p', from, to)
    return found.code === 0 ? found.raw : null
  }

  /** The root of the repository, and where the folder is in it, such as `web/`. Null without a repository. */
  async place(): Promise<{ root: string; prefix: string } | null> {
    if (!isInRepository(this.folder)) return null
    const [top, prefix] = await Promise.all([
      this.run('rev-parse', '--show-toplevel'),
      this.run('rev-parse', '--show-prefix'),
    ])
    if (top.code !== 0 || !top.output || prefix.code !== 0) return null
    return { root: resolve(top.output), prefix: prefix.output }
  }

  async position(): Promise<Position> {
    if (!isInRepository(this.folder)) return { branch: null, commitSha: null }
    const [branch, head] = await Promise.all([
      this.run('symbolic-ref', '--quiet', '--short', 'HEAD'),
      this.run('rev-parse', '--verify', 'HEAD'),
    ])
    const known = ({ code, output }: { code: number | null; output: string }) => (code === 0 && output ? output : null)
    return { branch: known(branch), commitSha: known(head) }
  }

  /** The commits that came after one, the newest first. All of them without one. */
  async commitsSince(commitSha: string | null): Promise<RunCommit[]> {
    const range = commitSha ? `${commitSha}..HEAD` : 'HEAD'
    const options = ['--no-show-signature', '--no-color', '-z', `--max-count=${RUN_COMMITS_MAX}`]
    const { code, raw } = await this.run('log', ...options, '--format=%H%x1f%cI%x1f%B', range, '--')
    if (code !== 0) return []
    return raw.split('\0').flatMap((entry) => {
      const [sha = '', date = '', message = ''] = entry.split('\x1f')
      const at = new Date(date)
      if (!sha.trim()) return []
      return [
        {
          sha: sha.trim(),
          message: message.trim().slice(0, MESSAGE_MAX),
          committedAt: Number.isNaN(at.getTime()) ? null : at.toISOString(),
        },
      ]
    })
  }

  /** What the code is now, with nothing left behind. Null for what is not known. */
  async stateIn(folder: WorkFolder): Promise<CodeState> {
    await ignoreRunsFolder(folder)
    const scratch = `${RUNS_FOLDER}/state-${randomUUID()}`
    const own = await folder.locate(scratch)
    await mkdir(own, { recursive: true })
    try {
      return await this.state(own)
    } finally {
      await folder.remove(scratch).catch(() => {})
    }
  }

  /** The same for another folder on this computer. */
  at(folder: string): GitFiles {
    return new GitFiles(folder, this.git)
  }

  /**
   * Keeps a state in the repository under the name of a ref. The files, the index, the branch and the stash stay as they
   * are. False when it could not be kept, or when the files are not those of the state any more.
   */
  async save(
    scratch: string,
    ref: string,
    { treeHash, message }: { treeHash: string; message: string },
  ): Promise<boolean> {
    const own = await this.apart(scratch)
    const head = await this.run('rev-parse', '--verify', 'HEAD')
    // A folder can only be made from a commit.
    if (!own || head.code !== 0) return false
    // The objects go to the repository this time, so the index has to be another one too.
    const env = { GIT_INDEX_FILE: join(scratch, 'saved-index') }
    try {
      if ((await this.treeWith(own.index, env)) !== treeHash) return false
      const commit = await this.runWith(SAVED_BY, TIMEOUT_MS, 'commit-tree', treeHash, '-p', head.output, '-m', message)
      return commit.code === 0 && (await this.run('update-ref', ref, commit.output)).code === 0
    } finally {
      await rm(env.GIT_INDEX_FILE, { force: true })
    }
  }

  /** The refs that start so, with the time they were made. */
  async saved(prefix: string): Promise<{ ref: string; at: Date }[]> {
    if (!isInRepository(this.folder)) return []
    const { code, output } = await this.run('for-each-ref', '--format=%(refname) %(committerdate:unix)', prefix)
    if (code !== 0 || !output) return []
    return output.split(/\r?\n/).map((line) => {
      const [ref = '', seconds] = line.split(' ')
      return { ref, at: new Date(Number(seconds) * 1000) }
    })
  }

  /** Git deletes the objects by itself later. */
  async forget(refs: readonly string[]): Promise<void> {
    for (const ref of refs) await this.run('update-ref', '-d', ref)
  }

  /** The files of a state that was kept, as one hash. Null when there is none with this name. */
  async treeOf(ref: string): Promise<string | null> {
    const { code, output } = await this.run('rev-parse', '--verify', '--quiet', `${ref}^{tree}`)
    return code === 0 && output ? output : null
  }

  /** Git keeps only the commit of a submodule, and not the files in it. */
  async hasSubmodules(ref: string): Promise<boolean> {
    return (await this.run('cat-file', '-e', `${ref}:.gitmodules`)).code === 0
  }

  /** The folder that the other working folders of the repository belong to. */
  async mainFolder(): Promise<string | null> {
    const { code, raw } = await this.run('worktree', 'list', '--porcelain')
    const path = /^worktree (.+?)\r?$/m.exec(raw)?.[1]
    return code === 0 && path ? resolve(path) : null
  }

  /**
   * Makes another working folder with the files of a state. They are changes there, as they were when it was kept.
   * False when git could not do it. Then nothing is left behind.
   */
  async restore(ref: string, path: string, branch: string): Promise<boolean> {
    // Never the branch of someone else.
    if ((await this.treeOf(`refs/heads/${branch}`)) !== null) return false
    const added = await this.runWith(
      {},
      RESTORE_TIMEOUT_MS,
      ...['worktree', 'add', '--no-checkout', '-b', branch, path, `${ref}^`],
    )
    if (added.code !== 0) {
      // Git makes the branch before the folder.
      await this.run('branch', '--quiet', '-D', branch)
      return false
    }
    const there = this.at(path)
    const files = await there.runWith({}, RESTORE_TIMEOUT_MS, 'read-tree', '--reset', '-u', ref)
    // Only the index goes back to the commit, so that the changes show.
    if (files.code === 0 && (await there.runWith({}, STATE_TIMEOUT_MS, 'reset', '--quiet')).code === 0) return true
    await this.removeWorktree(path, branch)
    return false
  }

  /** Makes another working folder with the last commit, on a new branch. False when git could not do it. */
  async addWorktree(path: string, branch: string): Promise<boolean> {
    if ((await this.treeOf(`refs/heads/${branch}`)) !== null) return false
    const { code } = await this.runWith({}, RESTORE_TIMEOUT_MS, 'worktree', 'add', '-b', branch, path, 'HEAD')
    if (code === 0) return true
    await this.removeWorktree(path, branch)
    await this.run('branch', '--quiet', '-D', branch)
    return false
  }

  /** Whether git leaves the file out, so that it cannot be committed by accident. */
  async isIgnored(path: string): Promise<boolean> {
    return (await this.run('check-ignore', '--quiet', '--', path)).code === 0
  }

  /** Deletes a working folder with everything in it. @param branch Deleted as well. */
  async removeWorktree(path: string, branch: string | null): Promise<boolean> {
    const { code } = await this.runWith({}, RESTORE_TIMEOUT_MS, 'worktree', 'remove', '--force', path)
    if (code === 0 && branch) await this.run('branch', '--quiet', '-D', branch)
    return code === 0
  }

  /** Makes git write to a folder of its own, and read from the repository as well. Null without a repository. */
  private async apart(scratch: string) {
    if (!isInRepository(this.folder)) return null
    const paths = await this.run('rev-parse', '--git-path', 'index', '--git-path', 'objects')
    const [index, objects] = paths.output.split(/\r?\n/).map((path) => resolve(this.folder, path))
    if (paths.code !== 0 || !index || !objects) return null
    const env = {
      GIT_INDEX_FILE: join(scratch, 'index'),
      GIT_OBJECT_DIRECTORY: join(scratch, 'objects'),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: [objects, process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES]
        .filter(Boolean)
        .join(delimiter),
    }
    return { index, env }
  }

  private async excludeFile(): Promise<string | null> {
    if (!isInRepository(this.folder)) return null
    const { code, output } = await this.run('rev-parse', '--git-path', 'info/exclude')
    return code === 0 && output ? resolve(this.folder, output) : null
  }

  private run(...args: string[]) {
    return this.runWith({}, TIMEOUT_MS, ...args)
  }

  private runWith(env: Record<string, string>, timeout: number, ...args: string[]) {
    return this.start(env, { timeout }, ...args)
  }

  private async start(
    env: Record<string, string>,
    { timeout, maxBytes = OUTPUT_MAX_BYTES, input }: { timeout: number; maxBytes?: number; input?: string },
    ...args: string[]
  ): Promise<{ code: number | null; output: string; raw: string }> {
    const { folder } = this
    const git = await this.git()
    if (!git) return { code: null, output: '', raw: '' }
    return new Promise((done) => {
      const options = {
        cwd: folder,
        timeout,
        windowsHide: true,
        maxBuffer: maxBytes,
        env: { ...process.env, ...env },
      }
      const child = execFile(git, args, options, (error, stdout) => {
        const code = error ? (typeof error.code === 'number' ? error.code : null) : 0
        done({ code, output: stdout.trim(), raw: stdout })
      })
      if (input === undefined) return
      // Git can end before it read everything. Its code says so.
      child.stdin?.on('error', () => {})
      child.stdin?.end(input)
    })
  }
}

/**
 * Git takes a file that is as old as the index for one that may have changed since, and reads it. So the copy has to be as
 * old as the index is. A change right after a checkout that leaves the size the same would not be seen otherwise.
 */
async function copyIndex(from: string, to: string): Promise<void> {
  const { atime, mtime } = await stat(from)
  await copyFile(from, to)
  await utimes(to, atime, mtime)
}

/** How many lines changed in each file. Between the parts is a zero, which no name can hold. */
function countsIn(lines: string) {
  const counts = new Map<string, { additions: number; deletions: number; binary: boolean }>()
  const numbers = lines.split('\0')
  for (let at = 0; at < numbers.length - 1; at++) {
    const [added = '', deleted = '', ...path] = numbers[at]!.split('\t')
    // For a renamed file, the old and the new name follow.
    const name = path.join('\t') || numbers[(at += 2)]!
    counts.set(name, { additions: Number(added) || 0, deletions: Number(deleted) || 0, binary: added === '-' })
  }
  return counts
}

/** Joins the two lists of git. */
function changedFiles(names: string, lines: string): ChangedFile[] {
  const counts = countsIn(lines)
  const files: ChangedFile[] = []
  const parts = names.split('\0')
  for (let at = 0; at < parts.length - 1; at++) {
    const status = STATUSES[parts[at]![0]!] ?? 'modified'
    const oldPath = status === 'renamed' || status === 'copied' ? parts[++at]! : null
    const path = parts[++at]!
    const count = counts.get(path) ?? { additions: 0, deletions: 0, binary: false }
    files.push({ path, oldPath, status, ...count, excluded: looksSecret(path) || looksSecret(oldPath ?? '') })
  }
  return files
}

/** The output of --raw -z: the modes and hashes, the status, and one or two paths. */
function repositoryChanges(raw: string, lines: string): RepositoryChange[] {
  const files: RepositoryChange[] = []
  const counts = countsIn(lines)
  const parts = raw.split('\0')
  for (let at = 0; at < parts.length - 1; at++) {
    const [, mode = '', , hash = '', status = ''] = parts[at]!.split(' ')
    const oldPath = status[0] === 'R' || status[0] === 'C' ? parts[++at]! : null
    const path = parts[++at]!
    const content = status[0] === 'D' ? null : `${mode} ${hash}`
    files.push({ path, oldPath, content, isNew: status[0] === 'A', isBinary: counts.get(path)?.binary ?? false })
  }
  return files
}

const ESCAPES: Record<string, string> = { a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r' }
/** Git puts a name with a quote or a line end in quotes, and ends one with a space with a tab. */
function nameIn(header: string): string {
  if (!header.startsWith('"')) return header.replace(/\t$/, '')
  return header
    .slice(1, header.lastIndexOf('"'))
    .replace(/\\([0-7]{3}|.)/g, (_, code: string) =>
      code.length === 3 ? String.fromCharCode(Number.parseInt(code, 8)) : (ESCAPES[code] ?? code),
    )
}

/** Reads a patch without context. It goes by the counts of each part, because a line can look like a header. */
function addedText(patch: string): AddedText[] {
  const files: AddedText[] = []
  let file: AddedText | null = null
  let at = 0
  const line = () => {
    const end = patch.indexOf('\n', at)
    const text = patch.slice(at, end < 0 ? undefined : end)
    at = end < 0 ? patch.length : end + 1
    return text
  }
  while (at < patch.length) {
    const text = line()
    if (text.startsWith('diff --git ')) file = null
    else if (text.startsWith('+++ ')) {
      file = { path: nameIn(text.slice(4)).slice(2), parts: [], removed: [] }
      files.push(file)
    } else if (text.startsWith('@@ ')) {
      const [, removed = '1', first = '1', count = '1'] = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text) ?? []
      const gone: string[] = []
      for (let left = Number(removed); left > 0 && at < patch.length; left--) gone.push(line().slice(1))
      if (gone.length > 0) file?.removed.push({ line: Math.max(1, Number(first)), text: gone.join('\n') })
      if (patch.startsWith('\\', at)) line() // "No newline at end of file"
      const lines: string[] = []
      for (let left = Number(count); left > 0 && at < patch.length; left--) lines.push(line().slice(1))
      if (lines.length > 0) file?.parts.push({ line: Number(first), text: lines.join('\n') })
    }
  }
  return files
}

const textOf = (file: string) => readFile(file, 'utf8').catch(() => '')
