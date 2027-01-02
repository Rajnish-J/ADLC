// Which GitHub account the platform has for the person, for the status bar. Knows nothing about VS Code. The platform keeps
// it, so the web app and every window show the same one (#245).
import type { GitHubAuthorization, PlatformEvent } from '@adlc/contracts'
import type { PlatformClient } from './client.js'
import type { Connection, ConnectionState } from './connection.js'

export class GitHubAccount {
  /** Undefined while it is not known, and for servers from before #242. */
  private account: GitHubAuthorization | null | undefined
  private who: string | null = null

  constructor(
    private readonly connection: { call: Connection<PlatformClient>['call'] },
    private readonly onChange: () => void,
  ) {}

  get current(): GitHubAuthorization | null | undefined {
    return this.account
  }

  /** Call it whenever the connection changes. */
  update(state: ConnectionState): void {
    if (state.status === 'connected') {
      const who = `${state.url} ${state.me.user.id}`
      if (this.who === who) return
      this.who = who
      this.account = undefined
    } else if (state.status === 'signedOut' || state.status === 'refused') {
      this.who = null
      this.account = undefined
    }
  }

  /** `ready` comes with every connection to the live events, the first one too. */
  onEvent({ type }: PlatformEvent): void {
    if (type === 'ready' || type === 'account.changed') void this.refresh()
  }

  private async refresh(): Promise<void> {
    const { who } = this
    if (!who) return
    try {
      const account = await this.connection.call((client) => client.gitHubAccount())
      // Somebody else can have signed in meanwhile.
      if (this.who === who) this.set(account)
    } catch {
      // It is only shown. What needs GitHub says itself what is wrong.
    }
  }

  /** Takes what the platform just answered. */
  set(account: GitHubAuthorization | null): void {
    this.account = account
    this.onChange()
  }
}
