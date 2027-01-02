// Google sign-in: the person is described by a signed ID token.
import 'server-only'
import type { SignInRequest } from '@adlc/contracts'
import type { OAuthClient } from '@adlc/core/env'
import { Google } from 'arctic'
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose'
import { finishSignIn, startSignIn, toSignInRequest, type Provider } from './oauthFlow.ts'
import { SignInFailure } from './signInError.ts'

const SCOPES = ['openid', 'email', 'profile']
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com']
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))

const client = ({ clientId, clientSecret }: OAuthClient, redirectUri: string) =>
  new Google(clientId, clientSecret, redirectUri)

/** Trades the code for an ID token and checks it. Google's tokens are not kept after this. */
async function verifyIdToken(
  oauth: OAuthClient,
  redirectUri: string,
  code: string,
  codeVerifier: string,
): Promise<JWTPayload> {
  try {
    const tokens = await client(oauth, redirectUri).validateAuthorizationCode(code, codeVerifier)
    const { payload } = await jwtVerify(tokens.idToken(), googleKeys, {
      algorithms: ['RS256'],
      issuer: ISSUERS,
      audience: oauth.clientId,
      requiredClaims: ['sub', 'iat', 'exp'],
    })
    return payload
  } catch (error) {
    // Only the kind of error: the message could quote what Google sent.
    throw new SignInFailure('provider_error', error instanceof Error ? error.name : undefined)
  }
}

export const google: Provider = {
  id: 'google',
  name: 'Google',
  authorizationUrl: (oauth, redirectUri, state, codeVerifier) =>
    client(oauth, redirectUri).createAuthorizationURL(state, codeVerifier, SCOPES),
  async prove(oauth, redirectUri, code, codeVerifier): Promise<SignInRequest> {
    const token = await verifyIdToken(oauth, redirectUri, code, codeVerifier)
    if (token.email_verified !== true) throw new SignInFailure('email_unverified')
    return toSignInRequest({
      provider: 'google',
      providerAccountId: token.sub,
      email: token.email,
      hostedDomain: token.hd ?? null,
      displayNames: [token.name],
      avatarUrl: token.picture,
    })
  },
}

/** GET /api/auth/google/start?returnTo=/path */
export const startGoogleSignIn = (request: Request): Promise<Response> => startSignIn(google, request)

/** GET /api/auth/google/callback */
export const finishGoogleSignIn = (request: Request): Promise<Response> => finishSignIn(google, request)
