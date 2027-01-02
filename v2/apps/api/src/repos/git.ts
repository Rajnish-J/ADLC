// The only place the API runs git. Every call goes through spawn('git', args), without a shell, with:
//   - the token passed only through GIT_CONFIG_* environment variables, never in argv, the address or a config file;
//   - credential helpers and prompts switched off, so nothing can pop up or hang;
//   - only the https transport (file for tests), a timeout, and credentials redacted from every message.
import { spawn } from 'node:child_process'
import { redactSecrets } from '@adlc/core'

export class GitError extends Error {
  constructor(
    /** The last three are answers to a push. */
    readonly kind:
      | 'auth'
      | 'not_found'
      | 'network'
      | 'timeout'
      | 'aborted'
      | 'missing_git'
      | 'other'
      | 'rejected'
      | 'protected'
      | 'forbidden',
    message: string,
    /** GitHub does not know the token, so it cannot help to ask for more rights. */
    readonly unknownToken = false,
  ) {
    super(message)
    this.name = 'GitError'
  }
}

export interface GitOptions {
  cwd?: string
  /** Sent to github.com only. */
  token?: string | null
  input?: string
  timeoutMs?: number
  /** Stops git when the API shuts down. */
  signal?: AbortSignal
  /** For tests, which fetch from a repository on disk. */
  allowFile?: boolean
  /** The index file and the author of a commit. */
  env?: Record<string, string>
}

const DEFAULT_TIMEOUT_MS = 5 * 60_000

const BASE_CONFIG = [
  'credential.helper=',
  'core.quotepath=off',
  'core.longpaths=true',
  'core.autocrlf=false',
  'gc.auto=0',
  'maintenance.auto=false',
].flatMap((setting) => ['-c', setting])

/** The secrets of the platform (v2/.env.example). git needs none of them, and starts programs of its own. */
const PLATFORM_SECRETS = [
  'DATABASE_URL',
  'POSTGRES_PASSWORD',
  'ORCHESTRATOR_TOKEN',
  'AUTH_SESSION_SECRET',
  'AUTH_SIGNING_KEY',
  'GOOGLE_CLIENT_SECRET',
  'GITHUB_CLIENT_SECRET',
  'GITHUB_APP_PRIVATE_KEY',
  'GITHUB_WEBHOOK_SECRET',
  'AI_API_KEY',
  'REPO_CREDENTIAL_KEY',
]

function gitEnv({ token, allowFile, env: extra }: GitOptions): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    GIT_ALLOW_PROTOCOL: allowFile ? 'https:file' : 'https',
    LC_ALL: 'C',
    LANG: 'C',
  }
  // Never inherit what a caller of the API set for its own repository.
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_CONFIG_COUNT']) delete env[name]
  for (const name of PLATFORM_SECRETS) delete env[name]
  Object.assign(env, extra)
  if (token) {
    env.GIT_CONFIG_COUNT = '1'
    env.GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraHeader'
    env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`
  }
  return env
}

/** Why GitHub did not take a push, or null when it is one of the failures any command can have. */
function pushFailure(stderr: string): GitError | null {
  if (/protected branch|GH006|GH013|rule violations|hook declined/i.test(stderr)) {
    return new GitError('protected', 'GitHub does not allow this push: the branch is protected.')
  }
  if (/\[(remote )?rejected\]|non-fast-forward|stale info|fetch first|cannot lock ref/i.test(stderr)) {
    return new GitError('rejected', 'The branch changed while pushing.')
  }
  if (/Permission to .+ denied|Write access to repository not granted|returned error: 403/i.test(stderr)) {
    return new GitError('forbidden', 'GitHub does not let your account write to this repository.')
  }
  return null
}

export function classify(stderr: string): GitError {
  if (/Authentication failed|could not read (Username|Password)|terminal prompts disabled|\b40[13]\b/i.test(stderr)) {
    // 403 is a token that GitHub knows, but that may not do this.
    const unknownToken = !/\b403\b/.test(stderr)
    return new GitError('auth', 'GitHub refused access. Check the Git connection of the repository.', unknownToken)
  }
  if (/not found|does not appear to be a git repository|\b404\b|does not exist/i.test(stderr)) {
    return new GitError('not_found', 'The repository was not found, or the connection does not reach it.')
  }
  if (/Could not resolve host|Failed to connect|Connection (timed out|refused|reset)|unable to access/i.test(stderr)) {
    return new GitError('network', 'GitHub could not be reached.')
  }
  const line = stderr.split(/\r?\n/).find((text) => /^(fatal|error):/i.test(text.trim()))
  return new GitError('other', redactSecrets(line?.replace(/^\s*(fatal|error):\s*/i, '') || 'git failed.'))
}

/** Runs git and gives its output as bytes. Rejects with a GitError whose message is safe to show. */
export function runGit(args: string[], options: GitOptions = {}): Promise<Buffer> {
  const { cwd, input, signal, timeoutMs = DEFAULT_TIMEOUT_MS } = options
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new GitError('aborted', 'The git operation was stopped.'))
    const child = spawn('git', [...BASE_CONFIG, ...args], { cwd, env: gitEnv(options), windowsHide: true })
    const out: Buffer[] = []
    const errors: Buffer[] = []
    let stopped: GitError | null = null
    const stop = (error: GitError) => {
      stopped = error
      child.kill('SIGKILL')
    }
    const abort = () => stop(new GitError('aborted', 'The git operation was stopped.'))
    const timer = setTimeout(() => stop(new GitError('timeout', 'The git operation timed out.')), timeoutMs)
    signal?.addEventListener('abort', abort, { once: true })
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
    child.stdout.on('data', (data: Buffer) => out.push(data))
    child.stderr.on('data', (data: Buffer) => errors.push(data))
    child.on('error', (error: NodeJS.ErrnoException) => {
      done()
      reject(
        error.code === 'ENOENT'
          ? new GitError('missing_git', 'git is not installed on the API server.')
          : new GitError('other', 'git could not be started.'),
      )
    })
    child.on('close', (code) => {
      done()
      if (stopped) reject(stopped)
      else if (code !== 0) {
        const stderr = Buffer.concat(errors).toString('utf8')
        reject((args[0] === 'push' && pushFailure(stderr)) || classify(stderr))
      } else resolve(Buffer.concat(out))
    })
    // git may exit before it has read all input; the close handler reports that.
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

export interface RemoteRefs {
  /** The default branch on GitHub. Null when it has none. */
  head: string | null
  /** Branch name to tip commit. */
  branches: Map<string, string>
}

/** The branches of a repository, without downloading anything. */
export async function lsRemote(url: string, options: GitOptions): Promise<RemoteRefs> {
  const text = (await runGit(['ls-remote', '--symref', url, 'HEAD', 'refs/heads/*'], options)).toString('utf8')
  let head: string | null = null
  const branches = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const symref = /^ref:\s+refs\/heads\/(.+)\tHEAD$/.exec(line)
    if (symref) head = symref[1]!
    const ref = /^([0-9a-f]{40,64})\trefs\/heads\/(.+)$/.exec(line)
    if (ref) branches.set(ref[2]!, ref[1]!)
  }
  return { head, branches }
}

export interface TreeEntry {
  mode: string
  type: 'blob' | 'commit'
  sha: string
  /** Bytes. 0 for a submodule. */
  size: number
  path: string
}

/** The files of a commit, from `git ls-tree -r -l -z`. */
export async function lsTree(commit: string, options: GitOptions): Promise<TreeEntry[]> {
  const output = await runGit(['ls-tree', '-r', '-l', '-z', '--full-tree', commit], options)
  const entries: TreeEntry[] = []
  for (const record of output.toString('utf8').split('\0')) {
    const tab = record.indexOf('\t')
    if (tab < 0) continue
    const [mode, type, sha, size] = record.slice(0, tab).split(/\s+/)
    entries.push({
      mode: mode!,
      type: type as TreeEntry['type'],
      sha: sha!,
      size: Number(size) || 0,
      path: record.slice(tab + 1),
    })
  }
  return entries
}

/** Objects of a local repository by their id. Callers ask for a limited number of bytes at a time. */
export async function catFiles(shas: string[], options: GitOptions): Promise<Map<string, Buffer>> {
  const objects = new Map<string, Buffer>()
  if (shas.length === 0) return objects
  const output = await runGit(['cat-file', '--batch'], { ...options, input: `${shas.join('\n')}\n` })
  // For each object: "<sha> <type> <size>\n<content>\n", or "<sha> missing\n".
  let position = 0
  while (position < output.length) {
    const end = output.indexOf('\n', position)
    if (end < 0) break
    const [sha, type, size] = output.toString('utf8', position, end).split(' ')
    position = end + 1
    if (type === 'missing' || size === undefined) continue
    objects.set(sha!, output.subarray(position, position + Number(size)))
    position += Number(size) + 1
  }
  return objects
}
