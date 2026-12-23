// Google sign-in: start and callback (ADR 0006, OAuth flow).
import 'server-only'
import { SIGN_IN_ERROR_DETAILS, SignInRequestSchema, type SignInError, type SignInRequest } from '@adlc/contracts'
import { loadSigningKey, loadWebConfig } from '@adlc/core/env'
import { generateCodeVerifier, generateState, Google } from 'arctic'
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose'
import { signInAtApi, type ApiAccess } from './apiClient.ts'
import { clearedFlowCookie, FLOW_SECONDS, flowCookie, readFlow } from './flowCookie.ts'
import { safeReturnPath } from './returnPath.ts'
import { SignInFailure } from './signInError.ts'

const CALLBACK_PATH = '/api/auth/google/callback'
const SCOPES = ['openid', 'email', 'profile']
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com']
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))

interface Settings extends ApiAccess {
  clientId: string
  google: Google
}

function readSettings(): Settings {
  const { authMode, google, apiUrl, webUrl } = loadWebConfig(process.env)
  const signingKey = loadSigningKey(process.env)
  if (authMode !== 'oauth' || !google || !signingKey) throw new SignInFailure('not_configured')
  // Built from WEB_URL, never from the request, so a forged Host header cannot change it.
  const redirectUri = new URL(CALLBACK_PATH, webUrl).href
  const { clientId, clientSecret } = google
  return { apiUrl, webUrl, signingKey, clientId, google: new Google(clientId, clientSecret, redirectUri) }
}

/** GET /api/auth/google/start?returnTo=/path */
export async function startGoogleSignIn(request: Request): Promise<Response> {
  try {
    const { google, webUrl } = readSettings()
    const state = generateState()
    const codeVerifier = generateCodeVerifier()
    const returnTo = safeReturnPath(new URL(request.url).searchParams.get('returnTo'))
    const cookie = flowCookie(webUrl, { state, codeVerifier, returnTo, startedAt: Date.now() })
    return redirect(google.createAuthorizationURL(state, codeVerifier, SCOPES), cookie)
  } catch (error) {
    return failure(error)
  }
}

/** GET /api/auth/google/callback. Whatever happens, the flow cookie is cleared: a callback works once. */
export async function finishGoogleSignIn(request: Request): Promise<Response> {
  const { webUrl } = loadWebConfig(process.env)
  const cookie = clearedFlowCookie(webUrl)
  try {
    const settings = readSettings()
    const { code, codeVerifier, returnTo } = readCallback(request, webUrl)
    const claims = toSignInRequest(await verifyCode(settings, code, codeVerifier))
    // #12 starts the session here, for the user the API returns.
    await signInAtApi(settings, claims)
    return redirect(new URL(returnTo, webUrl), cookie)
  } catch (error) {
    return failure(error, cookie)
  }
}

function readCallback(request: Request, webUrl: string): { code: string; codeVerifier: string; returnTo: string } {
  const params = new URL(request.url).searchParams
  const flow = readFlow(webUrl, request.headers.get('cookie'))
  // The browser drops the cookie when it expires, so a missing one most likely means the same.
  if (!flow || Date.now() - flow.startedAt > FLOW_SECONDS * 1000) throw new SignInFailure('state_expired')
  if (params.get('state') !== flow.state) throw new SignInFailure('state_invalid')
  const error = params.get('error')
  if (error === 'access_denied') throw new SignInFailure('consent_denied')
  const code = params.get('code')
  if (error || !code) throw new SignInFailure('provider_error', 'Google returned no code')
  return { code, codeVerifier: flow.codeVerifier, returnTo: safeReturnPath(flow.returnTo) }
}

/** Trades the code for an ID token and checks it. Google's tokens are not kept after this. */
async function verifyCode({ google, clientId }: Settings, code: string, codeVerifier: string): Promise<JWTPayload> {
  try {
    const tokens = await google.validateAuthorizationCode(code, codeVerifier)
    const { payload } = await jwtVerify(tokens.idToken(), googleKeys, {
      algorithms: ['RS256'],
      issuer: ISSUERS,
      audience: clientId,
      requiredClaims: ['sub', 'iat', 'exp'],
    })
    return payload
  } catch (error) {
    // Only the kind of error: the message could quote what Google sent.
    throw new SignInFailure('provider_error', error instanceof Error ? error.name : undefined)
  }
}

function toSignInRequest(token: JWTPayload): SignInRequest {
  if (token.email_verified !== true) throw new SignInFailure('email_unverified')
  const optional = SignInRequestSchema.shape
  const claims = SignInRequestSchema.safeParse({
    provider: 'google',
    providerAccountId: token.sub,
    email: token.email,
    emailVerified: true,
    hostedDomain: token.hd ?? null,
    // A name or picture we cannot use must not stop anyone from signing in.
    displayName: optional.displayName.safeParse(token.name).data ?? null,
    avatarUrl: optional.avatarUrl.safeParse(token.picture).data ?? null,
  })
  if (!claims.success) throw new SignInFailure('provider_error', 'unexpected ID token claims')
  return claims.data
}

function headers(cookie?: string): Headers {
  const result = new Headers({ 'cache-control': 'no-store' })
  if (cookie) result.append('set-cookie', cookie)
  return result
}

function redirect(url: URL, cookie: string): Response {
  const result = headers(cookie)
  result.set('location', url.href)
  return new Response(null, { status: 302, headers: result })
}

function failure(error: unknown, cookie?: string): Response {
  const known = error instanceof SignInFailure ? error : new SignInFailure('sign_in_failed', 'unexpected error')
  if (known.detail) console.error(`Google sign-in failed: ${known.code} (${known.detail})`)
  const { status, message } = SIGN_IN_ERROR_DETAILS[known.code]
  const body: SignInError = { error: known.code, message }
  return Response.json(body, { status, headers: headers(cookie) })
}
