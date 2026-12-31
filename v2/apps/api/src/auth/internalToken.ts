// Checks the tokens the web app signs (ADR 0006, API bearer). Each audience is accepted only where it belongs.
import { INTERNAL_AUTH_AUDIENCE, INTERNAL_TOKEN_SECONDS, TOKEN_TYPE } from '@adlc/contracts'
import type { PublicSigningKey } from '@adlc/core/env'
import { createLocalJWKSet, jwtVerify, type JWTPayload } from 'jose'

const CLOCK_SKEW_SECONDS = 30

/** Returns the claims of a valid `Authorization` header for one audience, and null for anything else. */
export function tokenVerifier(
  publicKeys: readonly PublicSigningKey[],
  issuer: string,
  audience: string,
  maxSeconds: number,
) {
  const keySet = createLocalJWKSet({ keys: publicKeys.map((key) => ({ ...key })) })
  return async (authorization: string | undefined): Promise<JWTPayload | null> => {
    const token = /^Bearer ([^\s]+)$/i.exec(authorization ?? '')?.[1]
    if (!token) return null
    try {
      const { payload, protectedHeader } = await jwtVerify(token, keySet, {
        algorithms: ['EdDSA'],
        typ: TOKEN_TYPE,
        issuer,
        audience,
        clockTolerance: CLOCK_SKEW_SECONDS,
        // Also refuses a token issued in the future.
        maxTokenAge: maxSeconds,
        requiredClaims: ['iat', 'exp'],
      })
      // jose accepts a missing kid when there is one key, and a list of audiences.
      const valid =
        protectedHeader.kid !== undefined && payload.aud === audience && payload.exp! - payload.iat! <= maxSeconds
      return valid ? payload : null
    } catch {
      return null
    }
  }
}

/** Returns a check that is true only for a valid token for the internal auth routes. */
export function internalTokenVerifier(publicKeys: readonly PublicSigningKey[], issuer: string) {
  const verify = tokenVerifier(publicKeys, issuer, INTERNAL_AUTH_AUDIENCE, INTERNAL_TOKEN_SECONDS)
  return async (authorization: string | undefined): Promise<boolean> => (await verify(authorization)) !== null
}
