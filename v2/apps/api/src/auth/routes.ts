// Internal auth routes. Only the web app calls them, with its own signed token.
import { SIGN_IN_ERROR_DETAILS, SignInRequestSchema } from '@adlc/contracts'
import type { PublicSigningKey } from '@adlc/core/env'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../db/client.js'
import { internalTokenVerifier } from './internalToken.js'
import { signIn, SignInRefused } from './signIn.js'

export interface InternalAuthOptions {
  db: Db
  publicKeys: readonly PublicSigningKey[]
  /** The web app's address (WEB_URL), which its tokens carry as `iss`. */
  issuer: string
}

export async function internalAuthRoutes(app: FastifyInstance, options: InternalAuthOptions): Promise<void> {
  const isWebApp = internalTokenVerifier(options.publicKeys, options.issuer)

  // Runs before the body is read.
  app.addHook('onRequest', async (request, reply) => {
    if (await isWebApp(request.headers.authorization)) return
    return reply.code(401).send({ error: 'unauthorized', message: 'This route only answers the web app.' })
  })

  app.post('/internal/auth/sign-in', async (request, reply) => {
    const body = SignInRequestSchema.safeParse(request.body)
    if (!body.success) {
      return reply.code(400).send({ error: 'invalid_request', message: 'The sign-in details are not valid.' })
    }
    try {
      return await signIn(options.db, body.data)
    } catch (error) {
      const code = error instanceof SignInRefused ? error.code : 'sign_in_failed'
      // The message of a database error can hold the person's email, so only its cause is logged.
      if (code === 'sign_in_failed') console.error('Sign-in failed:', describeFailure(error))
      const { status, message } = SIGN_IN_ERROR_DETAILS[code]
      return reply.code(status).send({ error: code, message })
    }
  })
}

function describeFailure(error: unknown): string {
  const cause = error instanceof Error ? (error.cause ?? error) : error
  if (!(cause instanceof Error)) return 'unknown error'
  return 'code' in cause ? `${cause.name} ${String(cause.code)}` : cause.name
}
