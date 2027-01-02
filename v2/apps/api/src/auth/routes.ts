// Internal auth routes. Only the web app calls them, with its own signed token.
import {
  isLinkErrorCode,
  LINK_ERROR_DETAILS,
  LinkCallSchema,
  SIGN_IN_ERROR_DETAILS,
  SignInCallSchema,
  SignOutEverywhereRequestSchema,
  SignOutRequestSchema,
  UnlinkCallSchema,
  type LinkResponse,
} from '@adlc/contracts'
import type { PublicSigningKey } from '@adlc/core/env'
import type { FastifyInstance, FastifyReply, onRequestAsyncHookHandler } from 'fastify'
import type { Db } from '../db/client.js'
import { describeFailure } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { connectGitHub, type UserTokenDeps } from '../repos/userTokens.js'
import { GitHubSignInFailed, LINK_CALLBACK_PATH, readGitHubAccount } from './github.js'
import { linkAccount, LinkRefused, unlinkAccount } from './identities.js'
import { internalTokenVerifier } from './internalToken.js'
import { signOut, signOutEverywhere, startSession } from './sessions.js'
import { signIn, SignInRefused } from './signIn.js'

export interface InternalAuthOptions {
  db: Db
  bus?: EventBus | undefined
  publicKeys: readonly PublicSigningKey[]
  /** The web app's address (WEB_URL), which its tokens carry as `iss`. */
  issuer: string
  /** AUTH_MODE is dev: the routes that sign in as a seeded user exist. */
  devSignIn?: boolean
  /** Without it, nobody can sign in with GitHub. */
  github?: UserTokenDeps | null
}

/** An `onRequest` hook that answers 401 unless the web app's own token is on the request. */
export function requireWebApp({ publicKeys, issuer }: InternalAuthOptions): onRequestAsyncHookHandler {
  const isWebApp = internalTokenVerifier(publicKeys, issuer)
  return async (request, reply) => {
    if (await isWebApp(request.headers.authorization)) return
    return reply.code(401).send({ error: 'unauthorized', message: 'This route only answers the web app.' })
  }
}

/** Answers with a code of `SIGN_IN_ERRORS`. */
function refuse(reply: FastifyReply, error: unknown): FastifyReply {
  const known = error instanceof SignInRefused || error instanceof GitHubSignInFailed
  const code = known ? error.code : 'sign_in_failed'
  // The message of a database error can hold the person's email, so only its cause is logged.
  if (!known) console.error('Sign-in failed:', describeFailure(error))
  if (error instanceof GitHubSignInFailed) {
    console.error(`GitHub sign-in failed: ${code} (${error.detail})`)
    if (error.retryAfterSeconds !== null) reply.header('retry-after', String(error.retryAfterSeconds))
  }
  const { status, message } = SIGN_IN_ERROR_DETAILS[code]
  return reply.code(status).send({ error: code, message })
}

/** Answers with a code of `LINK_ERROR_DETAILS`. */
function refuseLink(reply: FastifyReply, error: unknown): FastifyReply {
  const known = error instanceof LinkRefused || error instanceof GitHubSignInFailed
  const code = known && isLinkErrorCode(error.code) ? error.code : 'link_failed'
  if (code === 'link_failed') console.error('Changing the sign-in accounts failed:', describeFailure(error))
  if (error instanceof GitHubSignInFailed) console.error(`Linking GitHub failed: ${code} (${error.detail})`)
  const { status, message } = LINK_ERROR_DETAILS[code]
  return reply.code(status).send({ error: code, message })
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
      const { previousSid, ...proof } = body.data
      const github = 'code' in proof ? await readGitHubAccount(options, proof) : null
      const claims = 'code' in proof ? github!.claims : proof
      const result = await signIn(options.db, claims)
      if (result.outcome === 'linked') options.bus?.accountChanged(result.userId)
      const details = { provider: claims.provider, outcome: result.outcome }
      const sessionId = await startSession(options.db, result.userId, details, previousSid)
      if (github) {
        // The person is signed in whether or not this works. Under Account they see that GitHub is not connected.
        const { userId } = result
        const account = { id: claims.providerAccountId, login: github.login }
        const problem = await connectGitHub(options.github!, userId, account, github.grant, 'sign_in')
        if (problem) console.error(`GitHub was not connected at the sign-in: ${problem}`)
      }
      return { ...result, sessionId }
    } catch (error) {
      return refuse(reply, error)
    }
  })

  app.post('/internal/auth/link', async (request, reply) => {
    const body = LinkCallSchema.safeParse(request.body)
    if (!body.success) {
      return reply.code(400).send({ error: 'invalid_request', message: 'The account details are not valid.' })
    }
    const { proof, ...asker } = body.data
    try {
      const github = 'code' in proof ? await readGitHubAccount(options, proof, LINK_CALLBACK_PATH) : null
      const claims = 'code' in proof ? github!.claims : proof
      const linked = await linkAccount(options.db, asker, claims)
      if (linked.outcome === 'linked') options.bus?.accountChanged(asker.userId)
      const account = { id: claims.providerAccountId, login: github?.login ?? '' }
      const connectProblem = github
        ? await connectGitHub(options.github!, asker.userId, account, github.grant, 'link')
        : null
      return { ...linked, connectProblem } satisfies LinkResponse
    } catch (error) {
      return refuseLink(reply, error)
    }
  })

  app.post('/internal/auth/unlink', async (request, reply) => {
    const body = UnlinkCallSchema.safeParse(request.body)
    if (!body.success) {
      return reply.code(400).send({ error: 'invalid_request', message: 'Say which account to remove.' })
    }
    const { provider, ...asker } = body.data
    try {
      const sessionId = await unlinkAccount(options.db, asker, provider)
      if (provider === 'github') options.github?.github.forgetUserToken(asker.userId)
      options.bus?.accountChanged(asker.userId)
      return { sessionId }
    } catch (error) {
      return refuseLink(reply, error)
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
