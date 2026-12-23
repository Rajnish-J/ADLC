// Internal auth routes. Only the web app calls them, with its own signed token.
import {
  SIGN_IN_ERROR_DETAILS,
  SignInCallSchema,
  SignOutEverywhereRequestSchema,
  SignOutRequestSchema,
} from '@adlc/contracts'
import type { PublicSigningKey } from '@adlc/core/env'
import type { FastifyInstance, onRequestAsyncHookHandler } from 'fastify'
import type { Db } from '../db/client.js'
import { internalTokenVerifier } from './internalToken.js'
import { signOut, signOutEverywhere, startSession } from './sessions.js'
import { signIn, SignInRefused } from './signIn.js'

export interface InternalAuthOptions {
  db: Db
  publicKeys: readonly PublicSigningKey[]
  /** The web app's address (WEB_URL), which its tokens carry as `iss`. */
  issuer: string
  /** AUTH_MODE is dev: the routes that sign in as a seeded user exist. */
  devSignIn?: boolean
}

/** An `onRequest` hook that answers 401 unless the web app's own token is on the request. */
export function requireWebApp({ publicKeys, issuer }: InternalAuthOptions): onRequestAsyncHookHandler {
  const isWebApp = internalTokenVerifier(publicKeys, issuer)
  return async (request, reply) => {
    if (await isWebApp(request.headers.authorization)) return
    return reply.code(401).send({ error: 'unauthorized', message: 'This route only answers the web app.' })
  }
}

export async function internalAuthRoutes(app: FastifyInstance, options: InternalAuthOptions): Promise<void> {
  // Runs before the body is read.
  app.addHook('onRequest', requireWebApp(options))

  app.post('/internal/auth/sign-in', async (request, reply) => {
    const body = SignInCallSchema.safeParse(request.body)
    if (!body.success) {
      return reply.code(400).send({ error: 'invalid_request', message: 'The sign-in details are not valid.' })
    }
    try {
      const { previousSid, ...claims } = body.data
      const result = await signIn(options.db, claims)
      const details = { provider: claims.provider, outcome: result.outcome }
      return { ...result, sessionId: await startSession(options.db, result.userId, details, previousSid) }
    } catch (error) {
      const code = error instanceof SignInRefused ? error.code : 'sign_in_failed'
      // The message of a database error can hold the person's email, so only its cause is logged.
      if (code === 'sign_in_failed') console.error('Sign-in failed:', describeFailure(error))
      const { status, message } = SIGN_IN_ERROR_DETAILS[code]
      return reply.code(status).send({ error: code, message })
    }
  })

  app.post('/internal/auth/sign-out', async (request, reply) => {
    const body = SignOutRequestSchema.safeParse(request.body)
    if (!body.success) {
      return reply.code(400).send({ error: 'invalid_request', message: 'The session is not valid.' })
    }
    try {
      await signOut(options.db, body.data.sid)
    } catch (error) {
      console.error('Sign-out failed:', describeFailure(error))
      return reply.code(502).send({ error: 'sign_out_failed', message: 'Sign-out is not available right now.' })
    }
    return reply.code(204).send()
  })

  app.post('/internal/auth/sign-out-everywhere', async (request, reply) => {
    const body = SignOutEverywhereRequestSchema.safeParse(request.body)
    if (!body.success) {
      return reply.code(400).send({ error: 'invalid_request', message: 'The session is not valid.' })
    }
    try {
      if (!(await signOutEverywhere(options.db, body.data.sid, body.data.revokeTokens))) {
        return reply.code(401).send({ error: 'unauthorized', message: 'Sign in again.' })
      }
    } catch (error) {
      console.error('Sign-out everywhere failed:', describeFailure(error))
      return reply.code(502).send({ error: 'sign_out_failed', message: 'Sign-out is not available right now.' })
    }
    return reply.code(204).send()
  })
}

export function describeFailure(error: unknown): string {
  const cause = error instanceof Error ? (error.cause ?? error) : error
  if (!(cause instanceof Error)) return 'unknown error'
  return 'code' in cause ? `${cause.name} ${String(cause.code)}` : cause.name
}
