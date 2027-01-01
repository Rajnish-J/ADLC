// Git for the coding agent: fixed commands with arguments that were checked. Nothing in the settings of the repository or
// the person may start another program while it only reads.
import { execFile } from 'node:child_process'
import { isOpenPath, type Place } from './paths.js'
import { envOf, shown, type Shell } from './shell.js'
import { ToolError } from './tool.js'

const TIMEOUT_MS = 30_000
const OUTPUT_MAX_BYTES = 32 * 1024 * 1024
/** Without these, git waits for a password or writes to the index while it reads. */
const QUIET = { GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_EDITOR: 'true' }
const SETTINGS = ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '-c', 'color.ui=false']

/** A path as it is, whatever signs are in it. */
export const exactly = (path: string) => `:(literal)${path || '.'}`
const withoutPath = (path: string) => `:(exclude,literal)${path}`

export class AgentGit {
  private constructor(
    private readonly shell: Shell,
    private readonly program: string,
  ) {}

  static async open(shell: Shell): Promise<AgentGit> {
    const program = await shell.git()
    if (!program) throw new ToolError('Git was not found on this computer, or is switched off in VS Code.')
    const git = new AgentGit(shell, program)
    const { code } = await git.ask(['rev-parse', '--git-dir'])
    if (code !== 0) throw new ToolError('This folder is in no git repository.')
    return git
  }

  /** How to start it for something that takes long or runs the hooks of the project. */
  launch(args: readonly string[]) {
    return { launch: { program: this.program, args: [...SETTINGS, ...args] }, env: envOf(this.shell, { ...QUIET }) }
  }

  ask(
    args: readonly string[],
    { signal, input }: { signal?: AbortSignal; input?: string } = {},
  ): Promise<{ code: number | null; text: string; error: string }> {
    const { launch, env } = this.launch(args)
    return new Promise((done, fail) => {
      const options = {
        cwd: this.shell.folder.root,
        env,
        timeout: TIMEOUT_MS,
        maxBuffer: OUTPUT_MAX_BYTES,
        windowsHide: true,
        ...(signal ? { signal } : {}),
      }
      const child = execFile(launch.program, launch.args, options, (error, text, said) => {
        if (signal?.aborted) return fail(signal.reason as Error)
        const code = error ? (typeof error.code === 'number' ? error.code : null) : 0
        done({ code, text, error: code === null ? 'It took too long, or gave too much.' : said })
      })
      child.stdin?.on('error', () => {})
      child.stdin?.end(input ?? '')
    })
  }

  /** The output of something that has to work. */
  async must(args: readonly string[], more: { signal?: AbortSignal; input?: string } = {}): Promise<string> {
    const { code, text, error } = await this.ask(args, more)
    if (code !== 0) throw new ToolError(`Git could not do it: ${await shown(this.shell, error || text, 500, 1_500)}`)
    return text
  }

  /** The commit that a name stands for, such as HEAD~2, a branch or the start of a hash. */
  async commit(name: string): Promise<string> {
    // Git takes a colon for a file in a commit, and a minus at the start for an option.
    if (!/^[\p{L}\p{N}_@][\p{L}\p{N}_./@^~{}+-]*$/u.test(name) || name.includes('..')) {
      throw new ToolError(
        `${JSON.stringify(name)} is no name of one commit. Use a hash, a branch or a tag, such as HEAD~2.`,
      )
    }
    const { code, text } = await this.ask(['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`])
    if (code !== 0) throw new ToolError(`There is no commit ${name} here.`)
    return text.trim()
  }

  /** What limits a diff to a place, without the files that the guard keeps closed. */
  async openPaths(diff: readonly string[], place: Place, signal: AbortSignal) {
    const names = await this.must([...diff, '--name-only', '-z', '--', exactly(place.path)], { signal })
    const files = names.split('\0').filter(Boolean)
    const closed = files.filter((path) => !isOpenPath(path))
    return { files, closed, paths: [exactly(place.path), ...closed.map(withoutPath)] }
  }
}
