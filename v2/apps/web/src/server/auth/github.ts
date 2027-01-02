// GitHub sign-in with a GitHub App's user authorization (ADR 0009). The app's permissions decide what the token can
// read, so no scope is asked for. The web app only carries the code: the API trades it, and no GitHub token comes here.
import 'server-only'
import type { OAuthClient } from '@adlc/core/env'
import { CodeChallengeMethod, OAuth2Client } from 'arctic'
import { finishSignIn, startSignIn, type Provider } from './oauthFlow.ts'

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize'

/** Where a flow starts. Connecting GitHub uses the same app and PKCE; only the callback differs. */
export const gitHubAuthorizationUrl = (
  { clientId, clientSecret }: OAuthClient,
  redirectUri: string,
  state: string,
  codeVerifier: string,
): URL =>
  new OAuth2Client(clientId, clientSecret, redirectUri).createAuthorizationURLWithPKCE(
    AUTHORIZE_URL,
    state,
    CodeChallengeMethod.S256,
    codeVerifier,
    [],
  )

const github: Provider = {
  id: 'github',
  name: 'GitHub',
  authorizationUrl: gitHubAuthorizationUrl,
  prove: async (_oauth, _redirectUri, code, codeVerifier) => ({ provider: 'github', code, codeVerifier }),
}

/** GET /api/auth/github/start?returnTo=/path */
export const startGitHubSignIn = (request: Request): Promise<Response> => startSignIn(github, request)

/** GET /api/auth/github/callback */
export const finishGitHubSignIn = (request: Request): Promise<Response> => finishSignIn(github, request)
