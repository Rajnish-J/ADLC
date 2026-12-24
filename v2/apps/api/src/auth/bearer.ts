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
import type { onRequestAsyncHookHandler } from 'fastify'
import { clientOf, type AuthMethod } from '../audit/record.js'
import { tokenVerifier } from './internalToken.js'
import type { InternalAuthOptions } from './routes.js'
import { useSession } from './sessions.js'
import { useAccessToken } from './tokens.js'

declare module 'fastify' {
  interface FastifyRequest {
    /** The caller. Set on routes that use `requireUser`, as are the fields below. */
    me?: Me
    authMethod?: AuthMethod
    /** The client to record in the audit log. */
    auditClient?: AuditClient
    /** The personal access token that made the request. Set when `authMethod` is token. */
    tokenId?: string
    /** Whether the session's sign-in is recent enough for actions that ask for it. Never true for a token. */
    recentSignIn?: boolean
  }
}

/** An `onRequest` hook that answers 401 unless the request carries a bearer for a live session, or a usable token. */
export function requireUser({ db, publicKeys, issuer }: InternalAuthOptions): onRequestAsyncHookHandler {
  const verify = tokenVerifier(publicKeys, issuer, API_AUDIENCE, API_TOKEN_SECONDS)
  const fromSession = async (authorization: string | undefined) => {
    const claims = await verify(authorization)
    const sid = SessionHashSchema.safeParse(claims?.sid)
    const userId = UserSchema.shape.id.safeParse(claims?.sub)
    return sid.success && userId.success ? await useSession(db, sid.data, userId.data) : null
  }
  return async (request, reply) => {
    const { authorization } = request.headers
    const bearer = /^Bearer ([^\s]+)$/i.exec(authorization ?? '')?.[1]
    const isAccessToken = bearer?.startsWith(ACCESS_TOKEN_PREFIX)
    const found = isAccessToken ? await useAccessToken(db, bearer!) : await fromSession(authorization)
    if (!found) return reply.code(401).send({ error: 'unauthorized', message: 'Sign in again.' })
    // The schema keeps only the public fields.
    request.me = MeSchema.parse(found)
    request.authMethod = 'tokenId' in found ? 'token' : 'session'
    // The web app is the only client with sessions, so only a token request can say that it is another one.
    const isExtension = isAccessToken && request.headers[AUDIT_CLIENT_HEADER] === 'extension'
    request.auditClient = isExtension ? 'extension' : clientOf({ authMethod: request.authMethod })
    request.tokenId = 'tokenId' in found ? found.tokenId : undefined
    request.recentSignIn = 'recentSignIn' in found && found.recentSignIn
  }
}
