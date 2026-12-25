// The calls to GitHub's REST API that linking needs: checking a fine-grained token, reading an installation of the
// platform's GitHub App and minting its short-lived tokens (docs/adr/0009-github-integration.md). A credential is only
// ever sent to GitHub, in a header.
import type { GitHubAccountType, GitHubRepositorySelection } from '@adlc/contracts'
import { createPrivateKey, type KeyObject } from 'node:crypto'
import { SignJWT } from 'jose'
import { z } from 'zod'
import { HttpError } from '../errors.js'

const API = 'https://api.github.com'
const TIMEOUT_MS = 15_000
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
const UserBody = z.object({ id: z.number().int().positive() })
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

const TOKEN_URL = 'https://github.com/login/oauth/access_token'
/** What GitHub says about a code or a refresh token that is used up, expired or revoked. */
const REJECTED_GRANT = ['bad_verification_code', 'bad_refresh_token', 'invalid_grant', 'unverified_user_email']

const accountType = (type: string): GitHubAccountType => (type === 'Organization' ? 'organization' : 'user')

const rejected = () =>
  new HttpError(422, 'token_rejected', 'GitHub rejected the token. Check that it was copied completely and is current.')

export class GitHubClient {
  private readonly appId: string | null
  private readonly key: KeyObject | null
  private readonly fetch: typeof fetch
  private readonly now: () => number
  private readonly tokens = new Map<number, { token: string; expiresAt: number }>()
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
    // Classic tokens reach everything their user can, so they are never accepted (ADR 0009).
    if (!token.startsWith('github_pat_')) {
      throw new HttpError(422, 'token_rejected', 'Use a fine-grained personal access token (github_pat_…).')
    }
    const me = await this.call('/user', token)
    if (me.status === 401) throw rejected()
    const { login } = await this.read(me, Account)
    const target = await this.call(`/users/${encodeURIComponent(owner)}`, token)
    if (target.status === 404) throw new HttpError(422, 'owner_not_found', `GitHub has no account called ${owner}.`)
    const { type } = await this.read(target, Account)
    // For example "2027-01-31 12:00:00 UTC".
    const expires = Date.parse(me.headers.get('github-authentication-token-expiration') ?? '')
    return {
      account: login,
      accountType: accountType(type),
      expiresAt: Number.isNaN(expires) ? null : new Date(expires),
    }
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
  async installationToken(installationId: number): Promise<string> {
    const cached = this.tokens.get(installationId)
    if (cached && cached.expiresAt - TOKEN_MARGIN_MS > this.now()) return cached.token
    const response = await this.call(`/app/installations/${installationId}/access_tokens`, await this.appToken(), {
      method: 'POST',
      body: JSON.stringify({ permissions: { contents: 'read', metadata: 'read' } }),
    })
    if (response.status === 404) throw installationNotFound()
    const body = await this.read(response, InstallationTokenBody)
    this.tokens.set(installationId, { token: body.token, expiresAt: Date.parse(body.expires_at) })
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
    if (!body.access_token || !body.refresh_token || !body.expires_in || !body.refresh_token_expires_in) {
      throw new HttpError(
        502,
        'github_tokens_not_expiring',
        'The GitHub App must have expiring user tokens switched on.',
      )
    }
    return {
      accessToken: body.access_token,
      expiresAt: this.now() + body.expires_in * 1000,
      refreshToken: body.refresh_token,
      refreshExpiresAt: new Date(this.now() + body.refresh_token_expires_in * 1000),
    }
  }

  /** The id of the account a user token belongs to. */
  async userId(token: string): Promise<string> {
    const { id } = await this.read(await this.call('/user', token), UserBody)
    return String(id)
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

  private async call(path: string, bearer: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await this.fetch(`${API}${path}`, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          Authorization: `Bearer ${bearer}`,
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

  private async read<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
    if (response.status === 401) throw rejected()
    if (response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0') {
      throw new HttpError(503, 'github_rate_limited', 'GitHub is limiting requests. Try again later.')
    }
    if (!response.ok) throw new HttpError(502, 'github_error', `GitHub answered ${response.status}.`)
    const body = schema.safeParse(await response.json().catch(() => null))
    if (!body.success) throw new HttpError(502, 'github_error', 'GitHub sent an answer the platform could not read.')
    return body.data
  }
}

export const installationNotFound = () =>
  new HttpError(422, 'installation_not_found', 'The GitHub App is not installed there any more.')

function readPrivateKey(pem: string): KeyObject {
  try {
    return createPrivateKey(pem.replaceAll('\\n', '\n'))
  } catch {
    throw new Error('GITHUB_APP_PRIVATE_KEY is not a private key in PEM form.')
  }
}
