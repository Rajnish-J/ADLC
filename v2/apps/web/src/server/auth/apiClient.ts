import 'server-only'
import {
  API_AUDIENCE,
  API_TOKEN_SECONDS,
  DevSignInResponseSchema,
  DevUsersSchema,
  INTERNAL_AUTH_AUDIENCE,
  INTERNAL_TOKEN_SECONDS,
  SignInErrorSchema,
  SignInResponseSchema,
  TOKEN_TYPE,
  type DevSignInCall,
  type DevSignInResponse,
  type DevUser,
  type SignInCall,
  type SignInResponse,
  type SignOutEverywhereRequest,
} from '@adlc/contracts'
import type { SigningKey } from '@adlc/core/env'
import { importJWK, SignJWT } from 'jose'
import { sessionHash, type Session } from './sessionCookie.ts'
import { SignInFailure } from './signInError.ts'

const TIMEOUT_MS = 10_000

export interface ApiAccess {
  apiUrl: string
  webUrl: string
  signingKey: SigningKey
}

/** A signed token for the API. The browser never gets one. */
async function mint(
  { webUrl, signingKey }: ApiAccess,
  audience: string,
  seconds: number,
  claims: { sub?: string; sid?: string } = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'EdDSA', typ: TOKEN_TYPE, kid: signingKey.kid })
    .setIssuer(webUrl)
    .setAudience(audience)
    .setIssuedAt(now)
    .setExpirationTime(now + seconds)
    .sign(await importJWK({ ...signingKey }, 'EdDSA'))
}

/** The bearer for one call on behalf of a signed-in person. */
export function mintBearer(access: ApiAccess, { sessionId, userId }: Session): Promise<string> {
  return mint(access, API_AUDIENCE, API_TOKEN_SECONDS, { sub: userId, sid: sessionHash(sessionId) })
}

/** One call to an internal auth route: a POST when there is a body, else a GET. */
async function callInternal(access: ApiAccess, path: string, body?: unknown): Promise<Response> {
  const token = await mint(access, INTERNAL_AUTH_AUDIENCE, INTERNAL_TOKEN_SECONDS)
  return fetch(new URL(path, access.apiUrl), {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? null : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
}

/** Asks the API which user the verified person is, and for a new session. */
export async function signInAtApi(access: ApiAccess, call: SignInCall): Promise<SignInResponse> {
  let status: number
  let body: unknown
  let retryAfter: number | undefined
  try {
    const response = await callInternal(access, '/internal/auth/sign-in', call)
    status = response.status
    const wait = response.headers.get('retry-after')
    retryAfter = wait === null ? undefined : Number(wait)
    body = await response.json()
  } catch {
    throw new SignInFailure('sign_in_failed', 'the API did not answer')
  }
  if (status === 200) {
    const result = SignInResponseSchema.safeParse(body)
    if (result.success) return result.data
  }
  const refusal = SignInErrorSchema.safeParse(body)
  throw refusal.success
    ? new SignInFailure(refusal.data.error, undefined, retryAfter)
    : new SignInFailure('sign_in_failed', `the API answered ${status}`)
}

/** Revokes the session at the API. Throws when the API did not confirm it. */
export async function signOutAtApi(access: ApiAccess, { sessionId }: Session): Promise<void> {
  const response = await callInternal(access, '/internal/auth/sign-out', { sid: sessionHash(sessionId) })
  if (response.status !== 204) throw new Error(`the API answered ${response.status}`)
}

/** Ends every session of this person. False when this session is no longer live, so nothing was revoked. */
export async function signOutEverywhereAtApi(
  access: ApiAccess,
  { sessionId }: Session,
  revokeTokens: boolean,
): Promise<boolean> {
  const call: SignOutEverywhereRequest = { sid: sessionHash(sessionId), revokeTokens }
  const response = await callInternal(access, '/internal/auth/sign-out-everywhere', call)
  if (response.status === 401) return false
  if (response.status !== 204) throw new Error(`the API answered ${response.status}`)
  return true
}

/** The seeded users dev mode can sign in as. Throws when the API does not give them. */
export async function devUsersAtApi(access: ApiAccess): Promise<DevUser[]> {
  const response = await callInternal(access, '/internal/auth/dev-users')
  if (response.status !== 200) throw new Error(`the API answered ${response.status}`)
  return DevUsersSchema.parse(await response.json()).users
}

/** A new session for a seeded user, in dev mode. */
export async function devSignInAtApi(access: ApiAccess, call: DevSignInCall): Promise<DevSignInResponse> {
  const response = await callInternal(access, '/internal/auth/dev-sign-in', call)
  if (response.status !== 200) throw new Error(`the API answered ${response.status}`)
  return DevSignInResponseSchema.parse(await response.json())
}
