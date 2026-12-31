// The server that the tests of a project talk to. It is started only when nothing answers at its health address, and
// stopped after the tests.
import { setTimeout as wait } from 'node:timers/promises'
import type { TestServer } from '@adlc/contracts'
import { cleanEnv, launchOf } from './command.js'
import { TimedLines, type CapturedLog } from './logs.js'
import { Output, start, type Running } from './process.js'

const ANSWER_MS = 2_000
const POLL_MS = 250

/** Whether a server answers there and says that it works. */
export async function isHealthy(url: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const limit = AbortSignal.timeout(ANSWER_MS)
    const response = await fetch(url, { redirect: 'manual', signal: signal ? AbortSignal.any([signal, limit]) : limit })
    await response.body?.cancel()
    return response.status < 400
  } catch {
    return false
  }
}

export class ProjectServer {
  private readonly output = new Output()
  private readonly lines = new TimedLines((text) => this.output.add(text))
  private readonly running: Running
  private hasEnded = false

  /** @param cwd The full path of its folder. */
  constructor({ command }: TestServer, cwd: string) {
    const env = cleanEnv(process.env)
    const launch = launchOf(command, [], { folder: cwd, env })
    this.running = start(launch, { cwd, env, onText: (text) => this.lines.add(text) })
    const ended = () => void (this.hasEnded = true)
    this.running.ended.then(ended, ended)
  }

  /** False when it ended, was stopped, or did not answer in time. */
  async isReady(url: string, timeoutMs: number, signal: AbortSignal): Promise<boolean> {
    const until = Date.now() + timeoutMs
    while (!this.hasEnded && !signal.aborted && Date.now() < until) {
      if (await isHealthy(url, signal)) return true
      await wait(POLL_MS)
    }
    return false
  }

  get log(): CapturedLog {
    return { path: null, text: this.output.text }
  }

  async stop(): Promise<void> {
    await this.running.stop()
    this.lines.end()
  }
}
