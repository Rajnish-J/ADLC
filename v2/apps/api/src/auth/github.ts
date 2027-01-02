// Who signs in with GitHub (ADR 0006 and 0009). The API trades the code itself, so that no GitHub token is ever in the
// web app, and nothing that GitHub sent is in an error.
import { SignInRequestSchema, type GitHubCode, type SignInErrorCode, type SignInRequest } from '@adlc/contracts'
import { HttpError } from '../errors.js'
import { GitHubRateLimited, type UserGrant } from '../repos/github.js'
import type { InternalAuthOptions } from './routes.js'

const CALLBACK_PATH = '/api/auth/github/callback'
/** The one of a person who is signed in already and links their account. */
export const LINK_CALLBACK_PATH = '/api/auth/github/connect/callback'

/** GitHub did not say who the person is. */
export class GitHubSignInFailed extends Error {
  constructor(
    readonly code: SignInErrorCode,
    /** For the log. Never anything that GitHub sent. */
    readonly detail: string,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(code)
    this.name = 'GitHubSignInFailed'
  }
}

export interface GitHubAccount {
  claims: SignInRequest
  login: string
  /** What the platform needs to act as the person later. Null when the tokens of the app do not expire. */
  grant: UserGrant | null
}

/** Trades the code for a token, and reads who it belongs to. */
export async function readGitHubAccount(
  { github: deps, issuer }: Pick<InternalAuthOptions, 'github' | 'issuer'>,
  { code, codeVerifier }: GitHubCode,
  /** Where GitHub sent the person. It has to be the address the flow started with. */
  callbackPath = CALLBACK_PATH,
): Promise<GitHubAccount> {
  if (!deps?.userAuth) {
    throw new GitHubSignInFailed('not_configured', 'GITHUB_CLIENT_ID is not set for the API')
  }
  const { github, userAuth } = deps
  try {
    const traded = await github.trade(userAuth.client, {
      code,
      code_verifier: codeVerifier,
      redirect_uri: new URL(callbackPath, issuer).href,
    })
    if (!traded) throw new GitHubSignInFailed('provider_error', 'the code was not accepted')
    const [user, email] = await Promise.all([github.user(traded.accessToken), github.verifiedEmail(traded.accessToken)])
    if (email === null) throw new GitHubSignInFailed('email_unverified', 'no verified primary address')
    // A name or picture we cannot use must not stop anyone from signing in.
    const { displayName, avatarUrl } = SignInRequestSchema.shape
    const claims = SignInRequestSchema.safeParse({
      provider: 'github',
      providerAccountId: user.id,
      email,
      emailVerified: true,
      hostedDomain: null,
      displayName: displayName.safeParse(user.name).data ?? displayName.safeParse(user.login).data ?? null,
      avatarUrl: avatarUrl.safeParse(user.avatarUrl).data ?? null,
    })
    if (!claims.success) throw new GitHubSignInFailed('provider_error', 'unexpected account details')
    return { claims: claims.data, login: user.login, grant: traded.grant }
  } catch (error) {
    if (error instanceof GitHubRateLimited) {
      throw new GitHubSignInFailed('provider_rate_limited', error.code, error.retryAfterSeconds)
    }
    if (error instanceof HttpError) throw new GitHubSignInFailed('provider_error', error.code)
    throw error
  }
}
