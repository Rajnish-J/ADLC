// Who is calling: the bearer the web app mints for a signed-in person, checked against their session.
import { API_AUDIENCE, API_TOKEN_SECONDS, MeSchema, SessionHashSchema, UserSchema, type Me } from '@adlc/contracts'
import type { onRequestAsyncHookHandler } from 'fastify'
import { tokenVerifier } from './internalToken.js'
import type { InternalAuthOptions } from './routes.js'
import { useSession } from './sessions.js'

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in person. Set on routes that use `requireUser`. */
    me?: Me
  }
}

/** An `onRequest` hook that answers 401 unless the request carries a bearer for a live session. */
export function requireUser({ db, publicKeys, issuer }: InternalAuthOptions): onRequestAsyncHookHandler {
  const verify = tokenVerifier(publicKeys, issuer, API_AUDIENCE, API_TOKEN_SECONDS)
  return async (request, reply) => {
    const claims = await verify(request.headers.authorization)
    const sid = SessionHashSchema.safeParse(claims?.sid)
    const userId = UserSchema.shape.id.safeParse(claims?.sub)
    const found = sid.success && userId.success ? await useSession(db, sid.data, userId.data) : null
    if (!found) return reply.code(401).send({ error: 'unauthorized', message: 'Sign in again.' })
    // The schema keeps only the public fields.
    request.me = MeSchema.parse(found)
  }
}
