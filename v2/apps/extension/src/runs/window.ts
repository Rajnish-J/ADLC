// Tells the platform that this window is open and which harnesses it has, so that runs can start here. A window that
// is not heard from for a while counts as closed.
import type { ThisComputer } from '@adlc/contracts'
import type { PlatformClient } from '../platform/client.js'
import type { CallPlatform } from './material.js'

/** The platform expects this pace. */
export const BEAT_MS = 15_000

export type WindowClient = Pick<PlatformClient, 'windowOpen' | 'windowClosed'>

export class HarnessWindow {
  private timer: NodeJS.Timeout | undefined
  private isOnline = false
  private last: Promise<void> = Promise.resolve()

  constructor(
    readonly id: string,
    private readonly call: CallPlatform<WindowClient>,
    /** What can work here now. Nothing without a trusted folder. */
    private readonly harnesses: () => string[] | Promise<string[]>,
    /** What the window can do, of WINDOW_FEATURES. */
    private readonly features: () => Promise<string[]>,
    /** The computer it is on, for its person. */
    private readonly computer?: () => ThisComputer,
    private readonly beatMs = BEAT_MS,
  ) {}

  /** While somebody is signed in. */
  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.beat().catch(() => {}), this.beatMs)
    void this.beat().catch(() => {})
  }

  /** Call it when what can work here changed, and before a run that needs this window. */
  beat(): Promise<void> {
    if (!this.timer) return Promise.resolve()
    const beat = this.last.then(() => this.report())
    this.last = beat.catch(() => {})
    return beat
  }

  /** Signs the window off. It does not matter when that fails: silence does the same, only later. */
  async close(): Promise<void> {
    clearInterval(this.timer)
    this.timer = undefined
    await this.last
    await this.signOff().catch(() => {})
  }

  private async report(): Promise<void> {
    if (!this.timer) return
    const harnesses = await this.harnesses()
    if (harnesses.length === 0) return this.signOff()
    const features = await this.features()
    await this.call((client) => client.windowOpen(this.id, harnesses, features, this.computer?.()))
    this.isOnline = true
  }

  private async signOff(): Promise<void> {
    if (!this.isOnline) return
    this.isOnline = false
    await this.call((client) => client.windowClosed(this.id))
  }
}
