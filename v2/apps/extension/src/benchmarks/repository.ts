// The repository that the tasks of a benchmark come from. It makes a folder with the files of one commit and nothing else:
// no later commit, no remote, and no word of where it came from. So the solution of a task is not to be found in it.
import { execFile } from 'node:child_process'
import { chmod, lstat, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { WorkFolder } from '../runs/folder.js'

const TIMEOUT_MS = 30_000
/** Packs or writes all files of a large repository. */
const FILES_TIMEOUT_MS = 10 * 60_000
const OUTPUT_MAX_BYTES = 256 * 1024 * 1024
const CHANGES_MAX = 100

/** The same author and time everywhere, so that every try starts from the same commit. */
const COMMITTED_BY = Object.fromEntries(
  ['AUTHOR', 'COMMITTER'].flatMap((who) => [
    [`GIT_${who}_NAME`, 'ADLC'],
    [`GIT_${who}_EMAIL`, 'adlc@localhost'],
    [`GIT_${who}_DATE`, '2000-01-01T00:00:00Z'],
  ]),
)

/** A change that was merged. */
export interface MergedChange {
  sha: string
  /** What was there before it. */
  parent: string
  subject: string
  body: string
}

/** Why something cannot be done with the repository. Its message is for the person. */
export class RepositoryProblem extends Error {}

export class Repository {
  /** @param root Of the repository. @param git Gives the path of git. */
  constructor(
    readonly root: string,
    private readonly git: () => Promise<string | null>,
  ) {}

  /** Those of the commits that are not here. */
  async missing(commits: readonly string[]): Promise<string[]> {
    const found = await Promise.all(
      commits.map((commit) => this.run(this.root, ['cat-file', '-e', `${commit}^{tree}`])),
    )
    return commits.filter((_, at) => found[at]!.code !== 0)
  }

  /** What was merged into the branch that is checked out, the newest first. */
  async changes(): Promise<MergedChange[]> {
    const options = ['--first-parent', '--no-show-signature', '--no-color', '-z', `--max-count=${CHANGES_MAX}`]
    const { code, output } = await this.run(this.root, ['log', ...options, '--format=%H%x1f%P%x1f%s%x1f%b'])
    if (code !== 0) return []
    return output
      .toString('utf8')
      .split('\0')
      .flatMap((entry) => {
        const [sha = '', parents = '', subject = '', body = ''] = entry.split('\x1f')
        const [parent] = parents.split(' ')
        // The first commit of a repository has nothing before it.
        return parent ? [{ sha: sha.trim(), parent, subject, body: body.trim() }] : []
      })
  }

  /** The files that a change added, changed or deleted. */
  async filesOf({ sha, parent }: Pick<MergedChange, 'sha' | 'parent'>): Promise<string[]> {
    const { code, output } = await this.run(this.root, [
      'diff-tree',
      '-r',
      '--no-renames',
      '--name-only',
      '-z',
      parent,
      sha,
    ])
    return code === 0 ? output.toString('utf8').split('\0').filter(Boolean) : []
  }

  /** The names in the root folder of a commit. */
  async namesAt(commit: string): Promise<string[]> {
    const { code, output } = await this.run(this.root, ['ls-tree', '--name-only', '-z', commit])
    return code === 0 ? output.toString('utf8').split('\0').filter(Boolean) : []
  }

  /** Stands for all files of a commit. */
  treeOf(commit: string): Promise<string> {
    return this.must(this.root, ['rev-parse', '--verify', `${commit}^{tree}`])
  }

  /** Makes a new folder with the files of a commit, as the only commit of a new repository. */
  async makeFolder(commit: string, path: string): Promise<void> {
    const tree = await this.treeOf(commit)
    await mkdir(dirname(path), { recursive: true })
    // It fails when the folder is there already.
    await mkdir(path)
    try {
      const format = tree.length > 40 ? ['--object-format=sha256'] : []
      await this.must(path, ['init', '--quiet', '--template=', ...format])
      await this.must(path, ['symbolic-ref', 'HEAD', 'refs/heads/main'])
      const pack = join(path, '.git', 'objects', 'pack')
      await mkdir(pack, { recursive: true })
      // Only what belongs to these files is copied. A clone would bring the later work along.
      await this.must(this.root, ['pack-objects', '--quiet', '--revs', join(pack, 'pack')], { input: `${tree}\n` })
      const start = await this.must(path, ['commit-tree', tree, '-m', 'Start'], { env: COMMITTED_BY })
      await this.must(path, ['update-ref', 'refs/heads/main', start])
      await this.must(path, ['reset', '--quiet', '--hard'])
      // They say who made the folder, and when.
      for (const name of ['logs', 'ORIG_HEAD']) await rm(join(path, '.git', name), { recursive: true, force: true })
    } catch (error) {
      await removeFolder(path)
      throw error
    }
  }

  /** Puts files into a folder as they are in a commit. One that the commit does not have is deleted. */
  async putFiles(commit: string, files: readonly string[], folder: WorkFolder): Promise<void> {
    for (const file of files) {
      const target = await folder.locate(file)
      const listed = await this.run(this.root, ['ls-tree', '-z', commit, '--', `:(top,literal)${file}`])
      const mode = listed.output.toString('utf8').slice(0, 6)
      await rm(target, { recursive: true, force: true })
      if (listed.code === 0 && !mode) continue
      if (!mode.startsWith('100')) throw new RepositoryProblem(`${file} is not a plain file.`)
      // As a checkout would write it, so with the line ends of this computer.
      const { code, output } = await this.run(this.root, ['cat-file', '--filters', `${commit}:${file}`])
      if (code !== 0) throw new RepositoryProblem(`Git could not read ${file}.`)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, output)
      if (mode === '100755') await chmod(target, 0o755)
    }
  }

  private async must(cwd: string, args: string[], options: { input?: string; env?: object } = {}): Promise<string> {
    const { code, output } = await this.run(cwd, args, options)
    if (code !== 0) throw new RepositoryProblem('Git could not make a folder with the files of the task.')
    return output.toString('utf8').trim()
  }

  private async run(
    cwd: string,
    args: string[],
    { input, env = {} }: { input?: string; env?: object } = {},
  ): Promise<{ code: number | null; output: Buffer }> {
    const git = await this.git()
    if (!git) return { code: null, output: Buffer.alloc(0) }
    const isLong = ['pack-objects', 'reset'].includes(args[0]!)
    return new Promise((done) => {
      const options = {
        cwd,
        timeout: isLong ? FILES_TIMEOUT_MS : TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: OUTPUT_MAX_BYTES,
        encoding: 'buffer' as const,
        env: { ...process.env, ...env },
      }
      // A hook of the person must not run in a folder that is not theirs.
      const child = execFile(git, ['-c', 'core.hooksPath=/dev/null', ...args], options, (error, stdout) =>
        done({ code: error ? (typeof error.code === 'number' ? error.code : null) : 0, output: stdout }),
      )
      child.stdin?.on('error', () => {})
      child.stdin?.end(input ?? '')
    })
  }
}

/** Deletes a folder that was made here. False when something of it is left, such as a file that is open on Windows. */
export async function removeFolder(path: string): Promise<boolean> {
  try {
    // A link in its place leads to something else.
    if ((await lstat(path)).isSymbolicLink()) return false
    await rm(path, { recursive: true, force: true, maxRetries: 3 })
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
  }
}
