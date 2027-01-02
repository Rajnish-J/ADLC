// The calls to GitHub's REST API that linking needs: checking a fine-grained token, reading an installation of the
// platform's GitHub App and minting its short-lived tokens (docs/adr/0009-github-integration.md). A credential is only
// ever sent to GitHub, in a header.
import type { GitHubAccountType, GitHubRepositorySelection } from '@adlc/contracts'
import { createPrivateKey, type KeyObject } from 'node:crypto'
import { Readable } from 'node:stream'
import { SignJWT } from 'jose'
import { z } from 'zod'
import { HttpError } from '../errors.js'

const API = 'https://api.github.com'
const TIMEOUT_MS = 15_000
const DOWNLOAD_TIMEOUT_MS = 60_000
/** Where GitHub keeps the zips of repositories. */
const ARCHIVES = 'https://codeload.github.com/'
/** What a token for an installation may do, beside the files. Each is asked for alone: GitHub refuses all when one is missing. */
export type ReadRight = 'actions' | 'deployments' | 'pull_requests'

/** A cached installation token is replaced this long before it expires. */
const TOKEN_MARGIN_MS = 5 * 60_000

export interface GitHubAppSettings {
  appId: string
  /** The PEM GitHub offers for download. In one line, `\n` stands for a new line. */
  privateKey: string
}

export interface GitHubClientOptions {
  app?: GitHubAppSettings | null
  fetch?: typeof fetch
  now?: () => number
}

export interface TokenAccount {
  /** The GitHub account the token belongs to. */
  account: string
  accountType: GitHubAccountType
  /** Null for a token that does not expire. */
  expiresAt: Date | null
}

export interface Installation {
  owner: string
  accountType: GitHubAccountType
  repositorySelection: GitHubRepositorySelection
  suspended: boolean
}

const Account = z.object({ login: z.string(), type: z.string() })
const InstallationBody = z.object({
  account: Account,
  repository_selection: z.enum(['all', 'selected']),
  suspended_at: z.string().nullish(),
})
const InstallationTokenBody = z.object({ token: z.string(), expires_at: z.string() })
const UserBody = z.object({
  id: z.number().int().positive(),
  login: z.string().min(1),
  name: z.string().nullish(),
  avatar_url: z.string().nullish(),
})
const EmailsBody = z.array(z.object({ email: z.string(), primary: z.boolean(), verified: z.boolean() }))
const UserGrantBody = z.object({
  error: z.string().optional(),
  access_token: z.string().optional(),
  expires_in: z.number().positive().optional(),
  refresh_token: z.string().optional(),
  refresh_token_expires_in: z.number().positive().optional(),
})

/** The app's credentials for acting as a user (GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET). */
export interface OAuthCredentials {
  clientId: string
  clientSecret: string
}

export interface UserGrant {
  accessToken: string
  expiresAt: number
  /** Single-use: GitHub gives a new one with every refresh. */
  refreshToken: string
  refreshExpiresAt: Date
}

/** A person at GitHub, as their own token shows them. */
export interface GitHubUser {
  /** The login can be renamed and then taken by someone else. The id never changes. */
  id: string
  login: string
  name: string | null
  avatarUrl: string | null
}

/** GitHub wants fewer requests. */
export class GitHubRateLimited extends HttpError {
  constructor(
    /** How long to wait, when GitHub says so. */
    readonly retryAfterSeconds: number | null,
  ) {
    super(503, 'github_rate_limited', 'GitHub is limiting requests. Try again later.')
  }
}

/** GitHub understood a change and said no. `reasons` are its own words: text to look at or show, never to log. */
export class GitHubRefusal extends Error {
  constructor(
    readonly status: number,
    readonly reasons: string[],
    /** Which part of what was sent is wrong, when GitHub says so. */
    readonly fields: string[],
  ) {
    super(`GitHub refused it with ${status}`)
  }
}
const RefusalBody = z.object({
  message: z.string().catch(''),
  errors: z
    .array(z.union([z.string(), z.object({ message: z.string().optional(), field: z.string().optional() })]))
    .catch([]),
})

const TOKEN_URL = 'https://github.com/login/oauth/access_token'
/** What GitHub says about a code or a refresh token that is used up, expired or revoked. */
const REJECTED_GRANT = ['bad_verification_code', 'bad_refresh_token', 'invalid_grant', 'unverified_user_email']

const accountType = (type: string): GitHubAccountType => (type === 'Organization' ? 'organization' : 'user')

/** A fine-grained token that a person made. GitHub answers it in another way than a token of the app in some places. */
export const isPersonalToken = (token: string): boolean => token.startsWith('github_pat_')

const rejected = () =>
  new HttpError(422, 'token_rejected', 'GitHub rejected the token. Check that it was copied completely and is current.')

export class GitHubClient {
  private readonly appId: string | null
  private readonly key: KeyObject | null
  private readonly fetch: typeof fetch
  private readonly now: () => number
  /** By installation and what the token may do. */
  private readonly tokens = new Map<string, { token: string; expiresAt: number }>()
  /** The access tokens of users, by user id. Only in memory. */
  private readonly userTokens = new Map<string, { token: string; expiresAt: number }>()

  constructor({ app, fetch: send = fetch, now = Date.now }: GitHubClientOptions = {}) {
    this.appId = app?.appId ?? null
    this.key = app ? readPrivateKey(app.privateKey) : null
    this.fetch = send
    this.now = now
  }

  /** False without GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY. */
  get hasApp(): boolean {
    return this.key !== null
  }

  /**
   * Checks a fine-grained token and the owner it is meant for. GitHub does not say which owner a token was made for, so
   * whether it reaches a repository shows at the first sync.
   */
  async checkToken(token: string, owner: string): Promise<TokenAccount> {
    const { account, expiresAt } = await this.checkOwnToken(token, Account)
    const target = await this.call(`/users/${encodeURIComponent(owner)}`, token)
    if (target.status === 404) throw new HttpError(422, 'owner_not_found', `GitHub has no account called ${owner}.`)
    const { type } = await this.read(target, Account)
    return { account: account.login, accountType: accountType(type), expiresAt }
  }

  /** Whose token it is, and when it ends. Null for one without an end. */
  async checkPersonalToken(token: string): Promise<{ id: string; login: string; expiresAt: Date | null }> {
    const { account, expiresAt } = await this.checkOwnToken(token, UserBody)
    return { id: String(account.id), login: account.login, expiresAt }
  }

  private async checkOwnToken<T>(token: string, schema: z.ZodType<T>): Promise<{ account: T; expiresAt: Date | null }> {
    // Classic tokens reach everything their user can, so they are never accepted (ADR 0009).
    if (!isPersonalToken(token)) {
      throw new HttpError(422, 'token_rejected', 'Use a fine-grained personal access token (github_pat_…).')
    }
    const me = await this.call('/user', token)
    const account = await this.read(me, schema)
    // For example "2027-01-31 12:00:00 UTC".
    const expires = Date.parse(me.headers.get('github-authentication-token-expiration') ?? '')
    return { account, expiresAt: Number.isNaN(expires) ? null : new Date(expires) }
  }

  /**
   * An installation of the platform's app. It does not prove that the caller may use it: the setup route has to check
   * the id against the installations of the user (#26).
   */
  async getInstallation(installationId: number): Promise<Installation> {
    const response = await this.call(`/app/installations/${installationId}`, await this.appToken())
    if (response.status === 404) throw installationNotFound()
    const body = await this.read(response, InstallationBody)
    return {
      owner: body.account.login,
      accountType: accountType(body.account.type),
      repositorySelection: body.repository_selection,
      suspended: Boolean(body.suspended_at),
    }
  }

  /** A token that can read the repositories of an installation. It lasts an hour and is only kept in memory. */
  installationToken(installationId: number): Promise<string> {
    return this.mint(installationId, { contents: 'read', metadata: 'read' })
  }

  /**
   * A token that can only read CI or deployments. It is another one than that for the files, so an app that was installed
   * without these rights syncs as before (ADR 0009).
   */
  readToken(installationId: number, right: ReadRight): Promise<string> {
    return this.mint(installationId, { [right]: 'read', metadata: 'read' })
  }

  private async mint(installationId: number, permissions: Record<string, 'read'>): Promise<string> {
    const name = `${installationId}:${Object.keys(permissions).join()}`
    const cached = this.tokens.get(name)
    if (cached && cached.expiresAt - TOKEN_MARGIN_MS > this.now()) return cached.token
    const response = await this.call(`/app/installations/${installationId}/access_tokens`, await this.appToken(), {
      method: 'POST',
      body: JSON.stringify({ permissions }),
    })
    if (response.status === 404) throw installationNotFound()
    // GitHub's answer when the installation does not have what is asked for.
    if (response.status === 422) throw missingRights()
    const body = await this.read(response, InstallationTokenBody)
    this.tokens.set(name, { token: body.token, expiresAt: Date.parse(body.expires_at) })
    return body.token
  }

  cachedUserToken(userId: string): string | null {
    const cached = this.userTokens.get(userId)
    return cached && cached.expiresAt - TOKEN_MARGIN_MS > this.now() ? cached.token : null
  }

  cacheUserToken(userId: string, { accessToken, expiresAt }: UserGrant): void {
    this.userTokens.set(userId, { token: accessToken, expiresAt })
  }

  forgetUserToken(userId: string): void {
    // Expired rather than removed: the guard tests would read a map removal as a database write.
    this.userTokens.set(userId, { token: '', expiresAt: 0 })
  }

  /**
   * Trades a code, or a refresh token, for a user's tokens. Null when GitHub does not accept it any more. What GitHub
   * sends is never put in an error, because it can hold a token.
   */
  async userGrant(oauth: OAuthCredentials, params: Record<string, string>): Promise<UserGrant | null> {
    const traded = await this.trade(oauth, params)
    if (traded && !traded.grant) {
      throw new HttpError(
        502,
        'github_tokens_not_expiring',
        'The GitHub App must have expiring user tokens switched on.',
      )
    }
    return traded?.grant ?? null
  }

  /** The same, but the `grant` is null when the tokens of the app do not expire. Then only the access token is there. */
  async trade(
    oauth: OAuthCredentials,
    params: Record<string, string>,
  ): Promise<{ accessToken: string; grant: UserGrant | null } | null> {
    let response: Response
    try {
      response = await this.fetch(TOKEN_URL, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Accept: 'application/json', 'User-Agent': 'adlc-platform' },
        body: new URLSearchParams({ client_id: oauth.clientId, client_secret: oauth.clientSecret, ...params }),
      })
    } catch {
      throw new HttpError(502, 'github_unreachable', 'GitHub could not be reached. Try again.')
    }
    const body = await this.read(response, UserGrantBody)
    // GitHub answers 200 with an `error` field.
    if (body.error) {
      if (REJECTED_GRANT.includes(body.error)) return null
      throw new HttpError(502, 'github_error', 'GitHub refused the sign-in of the app.')
    }
    const accessToken = body.access_token
    if (!accessToken) throw new HttpError(502, 'github_error', 'GitHub sent an answer the platform could not read.')
    if (!body.refresh_token || !body.expires_in || !body.refresh_token_expires_in) return { accessToken, grant: null }
    const grant = {
      accessToken,
      expiresAt: this.now() + body.expires_in * 1000,
      refreshToken: body.refresh_token,
      refreshExpiresAt: new Date(this.now() + body.refresh_token_expires_in * 1000),
    }
    return { accessToken, grant }
  }

  /** The person a user token belongs to. */
  async user(token: string): Promise<GitHubUser> {
    const { id, login, name, avatar_url } = await this.read(await this.call('/user', token), UserBody)
    return { id: String(id), login, name: name ?? null, avatarUrl: avatar_url ?? null }
  }

  /** Their primary address, when GitHub verified it. The one on the profile can be private or unverified. */
  async verifiedEmail(token: string): Promise<string | null> {
    const emails = await this.read(await this.call('/user/emails?per_page=100', token), EmailsBody)
    return emails.find(({ primary, verified }) => primary && verified)?.email ?? null
  }

  /** Reads something of a repository. Without a token, as everybody can. */
  async get<T>(path: string, token: string | null, schema: z.ZodType<T>): Promise<T> {
    const response = await this.call(path, token)
    if (response.status === 404) throw new HttpError(404, 'github_not_found', 'GitHub does not show this.')
    if (response.status === 403 && !isLimited(response)) throw missingRights()
    return this.read(response, schema)
  }

  /**
   * Changes something of a repository, as the person whose token it is.
   * @throws GitHubRefusal when GitHub says no to it, and `github_outcome_unknown` when it may have been done all the same.
   */
  async change<T>(
    method: 'POST' | 'PUT',
    path: string,
    token: string,
    body: Record<string, unknown>,
    schema: z.ZodType<T>,
  ): Promise<T> {
    const unknown = () =>
      new HttpError(
        502,
        'github_outcome_unknown',
        'GitHub did not answer, so it may be done all the same. Look at GitHub before you try again.',
      )
    const response = await this.call(path, token, { method, body: JSON.stringify(body) }).catch(() => {
      throw unknown()
    })
    if (response.status >= 500) throw unknown()
    if (response.ok || response.status === 401 || isLimited(response)) return this.read(response, schema)
    const { message, errors } = RefusalBody.catch({ message: '', errors: [] }).parse(
      await response.json().catch(() => null),
    )
    const own = errors.map((error) => (typeof error === 'string' ? { message: error } : error))
    throw new GitHubRefusal(
      response.status,
      [message, ...own.flatMap((error) => error.message ?? [])].filter(Boolean),
      own.flatMap((error) => ('field' in error && error.field) || []),
    )
  }

  /** The zip of an artifact. Null when it is larger than allowed or is not there any more. */
  async artifact(path: string, token: string, maxBytes: number): Promise<Uint8Array | null> {
    const answer = await this.call(path, token, { redirect: 'manual' })
    const place = answer.headers.get('location')
    if (answer.status === 404 || answer.status === 410) return null
    if (answer.status === 403 && !isLimited(answer)) throw missingRights()
    if (answer.status !== 302 || !place?.startsWith('https://')) {
      throw new HttpError(502, 'github_error', `GitHub answered ${answer.status}.`)
    }
    try {
      // It is on another host. The address itself allows the download, so the token stays here.
      const file = await this.fetch(place, { redirect: 'error', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
      if (!file.ok || !file.body) return null
      const parts: Uint8Array[] = []
      let size = 0
      for await (const part of file.body as unknown as AsyncIterable<Uint8Array>) {
        size += part.length
        // Leaving the loop ends the download.
        if (size > maxBytes) return null
        parts.push(part)
      }
      return Buffer.concat(parts)
    } catch {
      throw new HttpError(502, 'github_unreachable', 'GitHub could not be reached. Try again.')
    }
  }

  /**
   * The zip of a branch, which is passed on while it arrives. With `check`, it is only asked whether there is one.
   * GitHub makes it of what is committed, without `.git`.
   */
  async archive(path: string, token: string | null, { check = false } = {}): Promise<Readable | null> {
    const answer = await this.call(path, token, { redirect: 'manual' })
    const place = answer.headers.get('location')
    if (answer.status === 404) throw new HttpError(404, 'github_not_found', 'GitHub does not show this.')
    if (answer.status === 403 && !isLimited(answer)) throw missingRights()
    if (answer.status !== 302 || !place?.startsWith(ARCHIVES)) {
      if (answer.ok || answer.status < 400) {
        throw new HttpError(502, 'github_error', 'GitHub sent an answer the platform could not read.')
      }
      await this.read(answer, z.unknown())
    }
    if (check) return null
    const stop = new AbortController()
    // The address itself allows the download, for some minutes. So the token stays here, and the address does too.
    const file = await within(stop, this.fetch(place!, { redirect: 'error', signal: stop.signal }))
    if (file.status === 404) throw new HttpError(404, 'github_not_found', 'GitHub does not show this.')
    if (!file.ok || !file.body) throw unreachable()
    return Readable.from(arriving(file.body, stop), { objectMode: false })
  }

  /** Asks GitHub for the app itself. Throws when its id and key are not accepted, or GitHub does not answer. */
  async checkApp(): Promise<void> {
    await this.read(await this.call('/app', await this.appToken()), z.object({ id: z.number() }))
  }

  /** The JWT that proves the caller is the app. GitHub accepts it for at most 10 minutes. */
  private appToken(): Promise<string> {
    if (!this.key || !this.appId) {
      throw new HttpError(503, 'github_app_not_configured', 'The GitHub App is not configured on the server.')
    }
    const seconds = Math.floor(this.now() / 1000)
    return new SignJWT({})
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(this.appId)
      .setIssuedAt(seconds - 60)
      .setExpirationTime(seconds + 9 * 60)
      .sign(this.key)
  }

  private async call(path: string, bearer: string | null, init: RequestInit = {}): Promise<Response> {
    try {
      return await this.fetch(`${API}${path}`, {
        redirect: 'error',
        ...init,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          ...(bearer === null ? {} : { Authorization: `Bearer ${bearer}` }),
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          // GitHub requires a User-Agent; a generic client name is enough.
          'User-Agent': 'adlc-platform',
        },
      })
    } catch {
      throw new HttpError(502, 'github_unreachable', 'GitHub could not be reached. Try again.')
    }
  }

  private waitFor({ headers }: Response): number | null {
    const wait = headers.get('retry-after')
    if (wait !== null && /^\d+$/.test(wait)) return Number(wait)
    const reset = Number(headers.get('x-ratelimit-reset'))
    return reset ? Math.max(0, Math.ceil(reset - this.now() / 1000)) : null
  }

  private async read<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
    if (response.status === 401) throw rejected()
    if (isLimited(response)) throw new GitHubRateLimited(this.waitFor(response))
    if (!response.ok) throw new HttpError(502, 'github_error', `GitHub answered ${response.status}.`)
    const body = schema.safeParse(await response.json().catch(() => null))
    if (!body.success) throw new HttpError(502, 'github_error', 'GitHub sent an answer the platform could not read.')
    return body.data
  }
}

const unreachable = () => new HttpError(502, 'github_unreachable', 'GitHub could not be reached. Try again.')

/** Waits for GitHub, but not for ever. Only the waiting counts, so a large file or a slow reader can take their time. */
async function within<T>(stop: AbortController, work: Promise<T>): Promise<T> {
  const timer = setTimeout(() => stop.abort(), DOWNLOAD_TIMEOUT_MS)
  try {
    return await work
  } catch {
    throw unreachable()
  } finally {
    clearTimeout(timer)
  }
}

/** The parts of a download, each asked for when the one before is passed on. Who stops reading ends the download. */
async function* arriving(body: ReadableStream<Uint8Array>, stop: AbortController): AsyncGenerator<Uint8Array> {
  const reader = body.getReader()
  try {
    for (;;) {
      const { done, value } = await within(stop, reader.read())
      if (done) return
      yield value
    }
  } finally {
    stop.abort()
  }
}

/** The last request that is allowed is answered as always, and says that none are left. */
const isLimited = ({ ok, status, headers }: Response) =>
  !ok && (status === 429 || headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after'))

const missingRights = () => new HttpError(409, 'github_missing_rights', 'The connection to GitHub may not read this.')

export const installationNotFound = () =>
  new HttpError(422, 'installation_not_found', 'The GitHub App is not installed there any more.')

function readPrivateKey(pem: string): KeyObject {
  try {
    return createPrivateKey(pem.replaceAll('\\n', '\n'))
  } catch {
    throw new Error('GITHUB_APP_PRIVATE_KEY is not a private key in PEM form.')
  }
}
