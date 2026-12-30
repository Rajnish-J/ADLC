// Runs one program and everything it starts, until it ends, takes too long or is not wanted any more.
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import type { Launch } from './command.js'

/** How long a program has to end by itself after it was asked to. */
const GRACE_MS = 3_000
/** How long the output of a program that ended is still read. Something it started can keep it open for ever. */
const DRAIN_MS = 500
/** Kept of the start and of the end of the output, each. */
const OUTPUT_KEPT = 100_000

/** Keeps the start and the end of a long text, in whole lines, so that no secret is cut in half. */
export class Output {
  private head = ''
  private tail = ''
  private leftOut = 0

  constructor(private readonly max = OUTPUT_KEPT) {}

  add(text: string): void {
    if (!this.tail && this.head.length < this.max) {
      this.head += text
      if (this.head.length <= this.max) return
      const at = this.head.lastIndexOf('\n', this.max) + 1 || this.max
      this.tail = this.head.slice(at)
      this.head = this.head.slice(0, at)
    } else this.tail += text
    if (this.tail.length > this.max * 2) this.shorten()
  }

  get text(): string {
    if (this.tail.length > this.max) this.shorten()
    const note = this.leftOut > 0 ? `[${this.leftOut} characters left out]\n` : ''
    return this.head + note + this.tail
  }

  private shorten(): void {
    const from = this.tail.length - this.max
    const at = this.tail.indexOf('\n', from) + 1 || from
    this.leftOut += at
    this.tail = this.tail.slice(at)
  }
}

export interface Running {
  /** Undefined when it never started. Elsewhere than on Windows it also stands for the group. */
  pid: number | undefined
  /** Resolves when it ended. The code is null when it was stopped. Rejects when it never started. */
  ended: Promise<number | null>
  /** Ends it and everything it started. */
  stop(): Promise<void>
}

export interface StartOptions {
  cwd: string
  env: NodeJS.ProcessEnv
  onText: (text: string) => void
  isWindows?: boolean
}

/** Windows has no groups of processes. Its own tool ends a program with everything below it. */
export const taskkill = (pid: number, env: NodeJS.ProcessEnv) =>
  new Promise<void>((done) => {
    const root = env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows'
    const args = ['/PID', String(pid), '/T', '/F']
    execFile(join(root, 'System32', 'taskkill.exe'), args, { windowsHide: true }, () => done())
  })

export function start(
  launch: Launch,
  { cwd, env, onText, isWindows = process.platform === 'win32' }: StartOptions,
  kill = taskkill,
): Running {
  const options = {
    cwd,
    env,
    windowsHide: true,
    // Without a keyboard, so that nothing waits for an answer or watches for changes.
    stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'],
    // In a group of its own, so that all of it can be ended.
    detached: !isWindows,
  }
  const child: ChildProcess =
    'line' in launch ? spawn(launch.line, { ...options, shell: true }) : spawn(launch.program, launch.args, options)
  for (const stream of [child.stdout, child.stderr]) stream?.setEncoding('utf8').on('data', onText)

  /** False when nothing of the group is left. */
  const signal = (name: NodeJS.Signals | 0): boolean => {
    try {
      return child.pid !== undefined && process.kill(-child.pid, name)
    } catch {
      return false
    }
  }
  let hasExited = false
  let isKilled = false
  const ended = new Promise<number | null>((done, fail) => {
    child.once('error', (error) => (child.pid === undefined ? fail(error) : undefined))
    child.once('exit', (code) => {
      hasExited = true
      // What it left behind would keep running, and keep the output open.
      if (!isWindows) signal('SIGTERM')
      const finish = () => {
        clearTimeout(timer)
        if (!isWindows) signal('SIGKILL')
        child.stdout?.destroy()
        child.stderr?.destroy()
        // Windows has no signals: a program that was ended has a code like one that failed.
        done(isKilled ? null : code)
      }
      const timer = setTimeout(finish, DRAIN_MS)
      child.once('close', finish)
    })
  })
  ended.catch(() => {})

  const stop = async () => {
    if (child.pid === undefined || hasExited) return
    if (isWindows) {
      isKilled = true
      await kill(child.pid, env)
    } else {
      signal('SIGTERM')
      const timer = setTimeout(() => signal('SIGKILL'), GRACE_MS)
      await ended.catch(() => {})
      clearTimeout(timer)
      return
    }
    await ended.catch(() => {})
  }
  return { pid: child.pid, ended, stop }
}

export type Ending = 'ended' | 'cancelled' | 'timeout'

/** Waits for a program to end, and ends it when the time is over or the signal says so. */
export async function untilEnd(
  running: Running,
  { timeoutMs, signal }: { timeoutMs: number; signal: AbortSignal },
): Promise<{ how: Ending; exitCode: number | null }> {
  let how: Ending = 'ended'
  const end = (reason: Ending) => {
    if (how !== 'ended') return
    how = reason
    void running.stop()
  }
  const timer = setTimeout(() => end('timeout'), timeoutMs)
  const cancel = () => end('cancelled')
  signal.addEventListener('abort', cancel, { once: true })
  if (signal.aborted) cancel()
  try {
    const exitCode = await running.ended
    return { how, exitCode: how === 'ended' ? exitCode : null }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
  }
}
