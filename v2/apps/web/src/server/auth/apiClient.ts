import 'server-only'
import {
  INTERNAL_AUTH_AUDIENCE,
  INTERNAL_TOKEN_SECONDS,
  SignInErrorSchema,
  SignInResultSchema,
  TOKEN_TYPE,
  type SignInRequest,
  type SignInResult,
} from '@adlc/contracts'
import type { SigningKey } from '@adlc/core/env'
import { importJWK, SignJWT } from 'jose'
import { SignInFailure } from './signInError.ts'

const TIMEOUT_MS = 10_000

export interface ApiAccess {
  apiUrl: string
  webUrl: string
  signingKey: SigningKey
}

/** A token for one call to an internal auth route. The browser never gets it. */
async function mintInternalToken({ webUrl, signingKey }: ApiAccess): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT()
    .setProtectedHeader({ alg: 'EdDSA', typ: TOKEN_TYPE, kid: signingKey.kid })
    .setIssuer(webUrl)
    .setAudience(INTERNAL_AUTH_AUDIENCE)
    .setIssuedAt(now)
    .setExpirationTime(now + INTERNAL_TOKEN_SECONDS)
    .sign(await importJWK({ ...signingKey }, 'EdDSA'))
}

/** Asks the API which user the verified person is. */
export async function signInAtApi(access: ApiAccess, claims: SignInRequest): Promise<SignInResult> {
  const token = await mintInternalToken(access)
  let status: number
  let body: unknown
  try {
    const response = await fetch(new URL('/internal/auth/sign-in', access.apiUrl), {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(claims),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    status = response.status
    body = await response.json()
  } catch {
    throw new SignInFailure('sign_in_failed', 'the API did not answer')
  }
  if (status === 200) {
    const result = SignInResultSchema.safeParse(body)
    if (result.success) return result.data
  }
  const refusal = SignInErrorSchema.safeParse(body)
  throw refusal.success
    ? new SignInFailure(refusal.data.error)
    : new SignInFailure('sign_in_failed', `the API answered ${status}`)
}
