// What git knows about a file of the folder, and the list of files it leaves alone on this computer only.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { delimiter, dirname, join, resolve } from 'node:path'
import { RUNS_FOLDER } from '../mcp/hooks.js'
import { withBlock, withoutBlock } from './block.js'
import type { WorkFolder } from './folder.js'
import { ignoreRunsFolder } from './material.js'

const TIMEOUT_MS = 10_000
/** A large repository with many changes takes longer. */
const STATE_TIMEOUT_MS = 30_000

/** The code as it is on this computer. Null for what git does not know. */
export interface CodeState {
  commitSha: string | null
  /** The same for the same content of all files, those that are not committed included. Without what git ignores. */
  treeHash: string | null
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
   * @param scratch An empty folder that is deleted later.
   */
  async state(scratch: string): Promise<CodeState> {
    if (!isInRepository(this.folder)) return { commitSha: null, treeHash: null }
    const head = await this.run('rev-parse', '--verify', 'HEAD')
    const commitSha = head.code === 0 ? head.output : null
    const paths = await this.run('rev-parse', '--git-path', 'index', '--git-path', 'objects')
    const [index, objects] = paths.output.split(/\r?\n/).map((path) => resolve(this.folder, path))
    if (paths.code !== 0 || !index || !objects) return { commitSha, treeHash: null }
    const own = { index: join(scratch, 'index'), objects: join(scratch, 'objects') }
    await mkdir(own.objects, { recursive: true })
    // With what git knows already, only files that changed are read. A new repository has no index.
    await copyFile(index, own.index).catch(() => {})
    const env = {
      GIT_INDEX_FILE: own.index,
      GIT_OBJECT_DIRECTORY: own.objects,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: [objects, process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES]
        .filter(Boolean)
        .join(delimiter),
    }
    const added = await this.runWith(env, STATE_TIMEOUT_MS, 'add', '--all', '--', ':/')
    const tree = added.code === 0 ? await this.runWith(env, STATE_TIMEOUT_MS, 'write-tree') : null
    return { commitSha, treeHash: tree?.code === 0 ? tree.output : null }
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
  ): Promise<{ code: number | null; output: string }> {
    const { folder } = this
    const git = await this.git()
    if (!git) return { code: null, output: '' }
    return new Promise((done) => {
      const options = { cwd: folder, timeout, windowsHide: true, env: { ...process.env, ...env } }
      execFile(git, args, options, (error, stdout) => {
        const code = error ? (typeof error.code === 'number' ? error.code : null) : 0
        done({ code, output: stdout.trim() })
      })
    })
  }
}

const textOf = (file: string) => readFile(file, 'utf8').catch(() => '')
