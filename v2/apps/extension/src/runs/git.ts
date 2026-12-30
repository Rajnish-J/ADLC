// What git knows about a file of the folder, and the list of files it leaves alone on this computer only.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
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
    const { index, env } = own
    await mkdir(env.GIT_OBJECT_DIRECTORY, { recursive: true })
    // With what git knows already, only files that changed are read. A new repository has no index.
    await copyFile(index, env.GIT_INDEX_FILE).catch(() => {})
    const added = await this.runWith(env, STATE_TIMEOUT_MS, 'add', '--all', '--', ':/')
    const tree = added.code === 0 ? await this.runWith(env, STATE_TIMEOUT_MS, 'write-tree') : null
    return { commitSha, treeHash: tree?.code === 0 ? tree.output : null }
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
      await copyFile(own.index, env.GIT_INDEX_FILE).catch(() => {})
      const added = await this.runWith(env, STATE_TIMEOUT_MS, 'add', '--all', '--', ':/')
      const tree = added.code === 0 ? await this.runWith(env, STATE_TIMEOUT_MS, 'write-tree') : null
      if (tree?.code !== 0 || tree.output !== treeHash) return false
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

  private async runWith(
    env: Record<string, string>,
    timeout: number,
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
        maxBuffer: OUTPUT_MAX_BYTES,
        env: { ...process.env, ...env },
      }
      execFile(git, args, options, (error, stdout) => {
        const code = error ? (typeof error.code === 'number' ? error.code : null) : 0
        done({ code, output: stdout.trim(), raw: stdout })
      })
    })
  }
}

/** Joins the two lists of git. Between their parts is a zero, which no name can hold. */
function changedFiles(names: string, lines: string): ChangedFile[] {
  const counts = new Map<string, { additions: number; deletions: number; binary: boolean }>()
  const numbers = lines.split('\0')
  for (let at = 0; at < numbers.length - 1; at++) {
    const [added = '', deleted = '', ...path] = numbers[at]!.split('\t')
    // For a renamed file, the old and the new name follow.
    const name = path.join('\t') || numbers[(at += 2)]!
    counts.set(name, { additions: Number(added) || 0, deletions: Number(deleted) || 0, binary: added === '-' })
  }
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

const textOf = (file: string) => readFile(file, 'utf8').catch(() => '')
