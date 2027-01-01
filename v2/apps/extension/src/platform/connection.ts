// Whether this window is signed in to the platform. Knows nothing about VS Code.
import type { Me } from '@adlc/contracts'
import { PlatformError, type PlatformClient } from './client.js'
import type { Credentials, CredentialStore } from './credentials.js'

export type ConnectionState =
  | { status: 'signedOut' }
  /** The stored sign-in is being read or checked for the first time. */
  | { status: 'connecting' }
  | { status: 'connected'; url: string; me: Me }
  /** The sign-in is kept and tried again. */
  | { status: 'offline'; url: string; reason: string }
  /** The token was revoked, or has expired. Only a new sign-in helps. */
  | { status: 'refused'; url: string }

/** How long to wait before an unreachable platform is tried again, and how long a good check counts. */
export const RECHECK_MS = 60_000

/** What the connection itself needs of a client. */
type SignInClient = Pick<PlatformClient, 'me' | 'platform' | 'revokeToken'>
type ClientFor<Client> = (credentials: Pick<Credentials, 'url' | 'token'>) => Client

const isSame = (a: Credentials | null, b: Credentials | null) => a?.url === b?.url && a?.token === b?.token

export class Connection<Client extends SignInClient = SignInClient> {
  private current: ConnectionState = { status: 'connecting' }
  private credentials: Credentials | null = null
  /** Goes up whenever the sign-in changes, so that an answer about the one before is ignored. */
  private generation = 0
  private checking: Promise<void> | null = null
  private checkedAt = 0
  private timer: NodeJS.Timeout | undefined
  private disposed = false

  constructor(
    private readonly store: CredentialStore,
    private readonly clientFor: ClientFor<Client>,
    private readonly onChange: (state: ConnectionState) => void,
  ) {}

  get state(): ConnectionState {
    return this.current
  }

  /** The address of the web app. Null when signed out. */
  get webUrl(): string | null {
    return this.credentials?.webUrl ?? null
  }

  /**
   * Takes over what is stored: at the start, and when any window changed it. Resolves once that is known, without
   * waiting for the platform to answer.
   */
  async reload(): Promise<void> {
    let stored: Credentials | null
    try {
      stored = await this.store.read()
    } catch {
      // Without secret storage nobody is signed in, and signing in shows the error.
      stored = null
    }
    if (this.current.status !== 'connecting' && isSame(stored, this.credentials)) return
    this.use(stored)
    if (!stored) return this.set({ status: 'signedOut' })
    this.set({ status: 'connecting' })
    void this.check()
  }

  /** Checks the sign-in again, unless that was done a moment ago or cannot change anything. */
  async recheck(): Promise<void> {
    const { status } = this.current
    if (status === 'offline' || (status === 'connected' && Date.now() - this.checkedAt >= RECHECK_MS))
      await this.check()
  }

  /**
   * Stores the sign-in once the platform accepted it. Throws a PlatformError when it did not.
   * @param isOwn The token was made for this computer, and is of no use elsewhere.
   */
  async signIn(url: string, token: string, isOwn = false): Promise<Me> {
    const client = this.clientFor({ url, token })
    const me = await client.me()
    const { webUrl } = await client.platform()
    const credentials = { url, webUrl, token, ...(isOwn ? { isOwn } : {}) }
    // What is stored and not what this window knows, because another window can have signed in meanwhile.
    const before = await this.store.read()
    await this.store.write(credentials)
    this.use(credentials)
    this.checkedAt = Date.now()
    this.set({ status: 'connected', url, me })
    // Nothing uses it any more. Otherwise the list in the web app would show this computer twice.
    if (before?.isOwn && before.token !== token)
      void this.clientFor(before)
        .revokeToken()
        .catch(() => {})
    return me
  }

  /** Revokes the token and forgets it. False when it is forgotten here but the platform may still accept it. */
  async signOut(): Promise<boolean> {
    const { credentials } = this
    let revoked = true
    if (credentials) {
      try {
        await this.clientFor(credentials).revokeToken()
      } catch (error) {
        // A refused token was already of no use.
        revoked = error instanceof PlatformError && error.failure === 'refused'
      }
    }
    await this.store.clear()
    this.use(null)
    this.set({ status: 'signedOut' })
    return revoked
  }

  /** Calls the platform as the person who is signed in. Asks for a new sign-in when the token no longer works. */
  async call<T>(work: (client: Client) => Promise<T>): Promise<T> {
    const { credentials } = this
    if (!credentials) throw new PlatformError('refused', 'Nobody is signed in.')
    try {
      return await work(this.clientFor(credentials))
    } catch (error) {
      if (error instanceof PlatformError && error.failure === 'refused') await this.refuse(credentials)
      throw error
    }
  }

  /** The platform refuses this sign-in. Another window can have replaced it, and its message may still be on the way. */
  private async refuse(refused: Credentials): Promise<void> {
    const stored = await this.store.read().catch(() => refused)
    if (this.credentials !== refused) return
    if (!isSame(stored, refused)) return this.reload()
    clearTimeout(this.timer)
    this.set({ status: 'refused', url: refused.url })
  }

  dispose(): void {
    this.disposed = true
    this.use(null)
  }

  private use(credentials: Credentials | null): void {
    this.credentials = credentials
    this.generation++
    this.checking = null
    clearTimeout(this.timer)
  }

  private check(): Promise<void> {
    if (this.checking) return this.checking
    const checking = this.ask(this.generation).finally(() => {
      if (this.checking === checking) this.checking = null
    })
    this.checking = checking
    return checking
  }

  private async ask(generation: number): Promise<void> {
    const { credentials } = this
    if (!credentials) return
    clearTimeout(this.timer)
    const { url } = credentials
    let state: ConnectionState
    try {
      state = { status: 'connected', url, me: await this.clientFor(credentials).me() }
    } catch (error) {
      if (error instanceof PlatformError && error.failure === 'refused') {
        if (generation === this.generation) await this.refuse(credentials)
        return
      }
      const reason = error instanceof PlatformError ? error.message : 'The platform could not be checked.'
      state = { status: 'offline', url, reason }
    }
    if (generation !== this.generation) return
    this.checkedAt = Date.now()
    this.set(state)
    if (state.status === 'offline') this.timer = setTimeout(() => void this.check(), RECHECK_MS)
  }

  private set(state: ConnectionState): void {
    if (this.disposed) return
    this.current = state
    this.onChange(state)
  }
}
