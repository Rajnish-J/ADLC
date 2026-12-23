// Personal access tokens: create, list and revoke. A token cannot list or create tokens, and can revoke only itself.
import { CreateAccessTokenSchema, UserSchema } from '@adlc/contracts'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { requireUser } from './bearer.js'
import type { InternalAuthOptions } from './routes.js'
import { createAccessToken, listAccessTokens, revokeAccessToken, type Actor } from './tokens.js'

const TokenIdSchema = UserSchema.shape.id

const actorOf = ({ me, authMethod }: FastifyRequest): Actor => ({
  userId: me!.user.id,
  orgId: me!.organization.id,
  authMethod: authMethod!,
})

const sessionRequired = (reply: FastifyReply) =>
  reply.code(403).send({ error: 'session_required', message: 'Sign in to the web app to manage tokens.' })

const notFound = (reply: FastifyReply) =>
  reply.code(404).send({ error: 'not_found', message: 'There is no such token.' })

export async function tokenRoutes(app: FastifyInstance, options: InternalAuthOptions): Promise<void> {
  const { db } = options
  // A database error's message holds the query, so the caller never sees it.
  app.setErrorHandler((error, _request, reply) => {
    const status = error instanceof Error && 'statusCode' in error ? Number(error.statusCode) : 500
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ error: 'invalid_request', message: 'The request is not valid.' })
    }
    console.error('Request failed:', error instanceof Error ? error.name : 'unknown error')
    return reply.code(500).send({ error: 'internal_error', message: 'Something went wrong. Try again.' })
  })
  app.addHook('onRequest', requireUser(options))

  app.get('/tokens', async (request, reply) => {
    if (request.authMethod !== 'session') return sessionRequired(reply)
    return { tokens: await listAccessTokens(db, request.me!.user.id) }
  })

  app.post('/tokens', async (request, reply) => {
    if (request.authMethod !== 'session') return sessionRequired(reply)
    if (!request.recentSignIn) {
      return reply
        .code(403)
        .send({ error: 'recent_sign_in_required', message: 'Sign in again, then create the token.' })
    }
    const body = CreateAccessTokenSchema.safeParse(request.body)
    if (!body.success) {
      return reply.code(400).send({ error: 'invalid_request', message: 'Give the token a name and a lifetime.' })
    }
    return reply.code(201).send(await createAccessToken(db, actorOf(request), body.data))
  })

  /** How a client signs itself out: it does not need to know the token's id. */
  app.delete('/tokens/current', async (request, reply) => {
    if (!request.tokenId) {
      return reply.code(400).send({ error: 'invalid_request', message: 'No token made this request.' })
    }
    await revokeAccessToken(db, actorOf(request), request.tokenId)
    return reply.code(204).send()
  })

  app.delete<{ Params: { id: string } }>('/tokens/:id', async (request, reply) => {
    const id = TokenIdSchema.safeParse(request.params.id)
    if (request.authMethod === 'token' && id.data !== request.tokenId) return sessionRequired(reply)
    if (!id.success || !(await revokeAccessToken(db, actorOf(request), id.data))) return notFound(reply)
    return reply.code(204).send()
  })
}
