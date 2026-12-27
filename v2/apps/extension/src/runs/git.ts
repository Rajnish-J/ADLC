// What git knows about a file of the folder, and the list of files it leaves alone on this computer only.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { withBlock, withoutBlock } from './block.js'

const TIMEOUT_MS = 10_000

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

  private async excludeFile(): Promise<string | null> {
    if (!isInRepository(this.folder)) return null
    const { code, output } = await this.run('rev-parse', '--git-path', 'info/exclude')
    return code === 0 && output ? resolve(this.folder, output) : null
  }

  private async run(...args: string[]): Promise<{ code: number | null; output: string }> {
    const { folder } = this
    const git = await this.git()
    if (!git) return { code: null, output: '' }
    return new Promise((done) => {
      execFile(git, args, { cwd: folder, timeout: TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
        const code = error ? (typeof error.code === 'number' ? error.code : null) : 0
        done({ code, output: stdout.trim() })
      })
    })
  }
}

const textOf = (file: string) => readFile(file, 'utf8').catch(() => '')
