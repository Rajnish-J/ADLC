// Follows what changes on the platform while somebody is signed in. Events say only what changed, and those missed while
// the stream was down are not repeated: the `ready` that every connection starts with means "look at everything again".
import type { PlatformEvent } from '@adlc/contracts'
import { PlatformError, type PlatformClient } from './client.js'
import type { Connection, ConnectionState } from './connection.js'

export const RETRY_MS = 1_000
const RETRY_MAX_MS = 30_000

type EventClient = Pick<PlatformClient, 'events'>

export class LiveEvents {
  private following: { who: string; stop: AbortController } | null = null

  constructor(
    private readonly connection: { call: Connection<PlatformClient>['call'] },
    private readonly onEvent: (event: PlatformEvent) => void,
    private readonly retryMs = RETRY_MS,
  ) {}

  /** Call it whenever the connection changes. While the platform is away, the stream tries again by itself. */
  update(state: ConnectionState): void {
    if (state.status === 'connected') {
      const who = `${state.url} ${state.me.user.id}`
      if (this.following?.who === who) return
      this.stop()
      const stop = new AbortController()
      this.following = { who, stop }
      void this.follow(stop.signal)
    } else if (state.status === 'signedOut' || state.status === 'refused') this.stop()
  }

  dispose(): void {
    this.stop()
  }

  private stop(): void {
    this.following?.stop.abort()
    this.following = null
  }

  private async follow(signal: AbortSignal): Promise<void> {
    let failures = 0
    while (!signal.aborted) {
      try {
        await this.connection.call(async (client: EventClient) => {
          for await (const event of client.events(signal)) {
            failures = 0
            if (!signal.aborted) this.onEvent(event)
          }
        })
      } catch (error) {
        // The connection asks for a new sign-in, and starts this again after it.
        if (error instanceof PlatformError && error.failure === 'refused') return
      }
      await pause(Math.min(this.retryMs * 2 ** failures++, RETRY_MAX_MS), signal)
    }
  }
}

/** Waits, but no longer than until the signal. */
export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })
}
