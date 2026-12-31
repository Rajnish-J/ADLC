// Who is calling: the bearer the web app mints for a signed-in person, checked against their session, or a personal
// access token.
import {
  ACCESS_TOKEN_PREFIX,
  API_AUDIENCE,
  API_TOKEN_SECONDS,
  AUDIT_CLIENT_HEADER,
  MeSchema,
  SessionHashSchema,
  UserSchema,
  type AuditClient,
  type Me,
} from '@adlc/contracts'
import type { FastifyRequest, onRequestAsyncHookHandler } from 'fastify'
import type { JWTPayload } from 'jose'
import { clientOf, type AuthMethod } from '../audit/record.js'
import type { Db } from '../db/client.js'
import type { FailureLimiter } from '../rateLimit.js'
import { tokenVerifier } from './internalToken.js'
import type { InternalAuthOptions } from './routes.js'
import { findSession, useSession } from './sessions.js'
import { findAccessToken, useAccessToken } from './tokens.js'

declare module 'fastify' {
  interface FastifyRequest {
    /** The caller. Set on routes that use `requireUser`, as are the fields below. */
    me?: Me
    authMethod?: AuthMethod
    /** The client to record in the audit log. */
    auditClient?: AuditClient
    /** The personal access token that made the request. Set when `authMethod` is token. */
    tokenId?: string
    /** The hash of the session that made the request. Set when `authMethod` is session. */
    sessionHash?: string
    /** Whether the session's sign-in is recent enough for actions that ask for it. Never true for a token. */
    recentSignIn?: boolean
  }
}

/**
 * An `onRequest` hook that answers 401 unless the request carries a bearer for a live session, or a usable token. With
 * `failures`, an address that sent too many bad ones gets 429, before the database is asked.
 */
export function requireUser(
  { db, publicKeys, issuer }: InternalAuthOptions,
  failures?: FailureLimiter,
): onRequestAsyncHookHandler {
  const verify = tokenVerifier(publicKeys, issuer, API_AUDIENCE, API_TOKEN_SECONDS)
  const fromSession = async (claims: JWTPayload) => {
    const sid = SessionHashSchema.safeParse(claims.sid)
    const userId = UserSchema.shape.id.safeParse(claims.sub)
    if (!sid.success || !userId.success) return null
    const found = await useSession(db, sid.data, userId.data)
    return found && { ...found, sessionHash: sid.data }
  }
  return async (request, reply) => {
    const { authorization } = request.headers
    const bearer = /^Bearer ([^\s]+)$/i.exec(authorization ?? '')?.[1]
    const isAccessToken = bearer?.startsWith(ACCESS_TOKEN_PREFIX)
    const claims = isAccessToken ? null : await verify(authorization)
    // What the web app signed is never held against the address: everyone in a browser comes from the web app's.
    const countFailure = claims ? undefined : failures?.check(request)
    const found = isAccessToken ? await useAccessToken(db, bearer!) : claims && (await fromSession(claims))
    if (!found) {
      countFailure?.()
      return reply.code(401).send({ error: 'unauthorized', message: 'Sign in again.' })
    }
    // The schema keeps only the public fields.
    request.me = MeSchema.parse(found)
    request.authMethod = 'tokenId' in found ? 'token' : 'session'
    // The web app is the only client with sessions, so only a token request can say that it is another one.
    const isExtension = isAccessToken && request.headers[AUDIT_CLIENT_HEADER] === 'extension'
    request.auditClient = isExtension ? 'extension' : clientOf({ authMethod: request.authMethod })
    request.tokenId = 'tokenId' in found ? found.tokenId : undefined
    request.sessionHash = 'sessionHash' in found ? found.sessionHash : undefined
    request.recentSignIn = 'recentSignIn' in found && found.recentSignIn
  }
}

/** An `onRequest` hook that refuses personal access tokens, for what a leaked token must never do. */
export const sessionOnly =
  (message: string): onRequestAsyncHookHandler =>
  async (request, reply) => {
    if (request.authMethod === 'session') return
    return reply.code(403).send({ error: 'session_required', message })
  }

/**
 * The caller of a request that is still open, as they are now. Null once their session or token has ended. It does not
 * count as using either one, so an open stream never keeps a session alive.
 */
export async function currentCaller(db: Db, request: FastifyRequest): Promise<Me | null> {
  const { me, sessionHash, tokenId } = request
  const found = tokenId
    ? await findAccessToken(db, tokenId)
    : me && sessionHash
      ? await findSession(db, sessionHash, me.user.id)
      : null
  return found && MeSchema.parse(found)
}
