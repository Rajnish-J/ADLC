// Checks the short-lived token that only the web app can sign, on the internal auth routes (ADR 0006, API bearer).
import { INTERNAL_AUTH_AUDIENCE, INTERNAL_TOKEN_SECONDS, TOKEN_TYPE } from '@adlc/contracts'
import type { PublicSigningKey } from '@adlc/core/env'
import { createLocalJWKSet, jwtVerify } from 'jose'

const CLOCK_SKEW_SECONDS = 30

/** Returns a check that is true only for a valid `Authorization` header. */
export function internalTokenVerifier(publicKeys: readonly PublicSigningKey[], issuer: string) {
  const keySet = createLocalJWKSet({ keys: publicKeys.map((key) => ({ ...key })) })
  return async (authorization: string | undefined): Promise<boolean> => {
    const token = /^Bearer ([^\s]+)$/i.exec(authorization ?? '')?.[1]
    if (!token) return false
    try {
      const { payload, protectedHeader } = await jwtVerify(token, keySet, {
        algorithms: ['EdDSA'],
        typ: TOKEN_TYPE,
        issuer,
        audience: INTERNAL_AUTH_AUDIENCE,
        clockTolerance: CLOCK_SKEW_SECONDS,
        // Also refuses a token issued in the future.
        maxTokenAge: INTERNAL_TOKEN_SECONDS,
        requiredClaims: ['iat', 'exp'],
      })
      // jose accepts a missing kid when there is one key, and a list of audiences.
      return (
        protectedHeader.kid !== undefined &&
        payload.aud === INTERNAL_AUTH_AUDIENCE &&
        payload.exp! - payload.iat! <= INTERNAL_TOKEN_SECONDS
      )
    } catch {
      return false
    }
  }
}
