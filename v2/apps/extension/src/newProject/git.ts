// What git does for a new project: the first commit, and a push to a repository that is still empty. It never forces one.
import { execFile } from 'node:child_process'

const TIMEOUT_MS = 30_000
/** Somebody may have to sign in to GitHub in a window of their own first. */
const GITHUB_TIMEOUT_MS = 180_000
const REASON_MAX = 300
export const FIRST_BRANCH = 'main'

export interface GitResult {
  ok: boolean
  output: string
  /** The last thing git said, to show. */
  reason: string
}

/** Runs git in a folder. */
export type RunGit = (folder: string, args: string[], timeoutMs?: number) => Promise<GitResult>

/** An address can have a name and a password in it, when somebody set git up that way. */
const withoutSecrets = (text: string) => text.replace(/\/\/[^/@\s]+@/g, '//')

/** @param git Where git is, as the Git extension of VS Code found it. */
export const gitRunner =
  (git: string): RunGit =>
  (folder, args, timeout = TIMEOUT_MS) =>
    new Promise((done) => {
      const options = {
        cwd: folder,
        timeout,
        windowsHide: true,
        // Nobody can answer in a terminal here. A window to sign in still opens.
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      }
      execFile(git, args, options, (error, stdout, stderr) => {
        const lines = withoutSecrets(stderr).trim().split('\n')
        const said = lines.filter((line) => /^(fatal|error|remote):/i.test(line)).at(-1) ?? lines.at(-1) ?? ''
        done({ ok: error === null, output: stdout.trim(), reason: said.trim().slice(0, REASON_MAX) })
      })
    })

/** What went wrong, and null when nothing did. The files stay in any case. */
export async function firstCommit(run: RunGit, folder: string, message: string): Promise<string | null> {
  const made = await run(folder, ['init', '--quiet', `--initial-branch=${FIRST_BRANCH}`])
  if (!made.ok) return `git could not make a repository: ${made.reason || 'it did not answer'}`
  const added = await run(folder, ['add', '--all'])
  const committed = added.ok ? await run(folder, ['commit', '--quiet', '--message', message]) : added
  if (committed.ok) return null
  const known = await Promise.all(['user.name', 'user.email'].map((name) => run(folder, ['config', name])))
  return known.every(({ output }) => output)
    ? `git could not make the first commit: ${committed.reason || 'it did not answer'}`
    : 'git does not know your name yet. Run git config --global user.name "…" and git config --global user.email "…", then commit the files.'
}

/** Whether a repository has nothing in it, not even on another branch. Or why that is not known. */
export async function isEmptyRepository(
  run: RunGit,
  folder: string,
  url: string,
): Promise<boolean | { reason: string }> {
  const { ok, output, reason } = await run(folder, ['ls-remote', '--', url], GITHUB_TIMEOUT_MS)
  return ok ? output === '' : { reason: reason || 'GitHub did not answer' }
}

/** Git itself refuses it when somebody else was faster. Null when it worked. */
export async function pushTo(run: RunGit, folder: string, url: string): Promise<string | null> {
  const known = await run(folder, ['remote', 'get-url', 'origin'])
  const named = await run(folder, known.ok ? ['remote', 'set-url', 'origin', url] : ['remote', 'add', 'origin', url])
  const pushed = named.ok
    ? await run(folder, ['push', '--set-upstream', 'origin', FIRST_BRANCH], GITHUB_TIMEOUT_MS)
    : named
  return pushed.ok ? null : pushed.reason || 'GitHub did not answer'
}
