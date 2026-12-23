// The session cookie, `__Host-adlc_session` (ADR 0006, Web sessions). It is encrypted, so the browser learns nothing
// from it and cannot change it. Whether the session is still live is for the API to say.
import 'server-only'
import { createHash, hkdfSync } from 'node:crypto'
import { SESSION_MAX_SECONDS, SessionIdSchema } from '@adlc/contracts'
import { EncryptJWT, jwtDecrypt } from 'jose'
import { z } from 'zod'
import { readCookie, serializeCookie } from './cookies.ts'

const NAME = 'adlc_session'

const SessionSchema = z.object({ sessionId: SessionIdSchema, userId: z.uuid() })
export type Session = z.infer<typeof SessionSchema>

/** What the API knows the session by. The session id itself never leaves the web app after sign-in. */
export const sessionHash = (sessionId: string): string => createHash('sha256').update(sessionId).digest('hex')

/** The label keeps this key apart from any other made from the same secret. */
const key = (secret: string) => new Uint8Array(hkdfSync('sha256', secret, '', 'adlc session cookie v1', 32))

export async function sessionCookie(webUrl: string, secret: string, session: Session): Promise<string> {
  const value = await new EncryptJWT({ ...session })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + SESSION_MAX_SECONDS)
    .encrypt(key(secret))
  return serializeCookie(webUrl, NAME, value, SESSION_MAX_SECONDS)
}

export const clearedSessionCookie = (webUrl: string): string => serializeCookie(webUrl, NAME, '', 0)

/** The session in the request's cookies, or null when there is none or it cannot be trusted. */
export async function readSession(
  webUrl: string,
  secret: string,
  cookieHeader: string | null,
): Promise<Session | null> {
  const value = readCookie(webUrl, NAME, cookieHeader)
  if (!value) return null
  try {
    const { payload } = await jwtDecrypt(value, key(secret), {
      keyManagementAlgorithms: ['dir'],
      contentEncryptionAlgorithms: ['A256GCM'],
      requiredClaims: ['exp'],
    })
    return SessionSchema.safeParse(payload).data ?? null
  } catch {
    return null
  }
}
