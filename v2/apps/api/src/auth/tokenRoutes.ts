// Personal access tokens: create, list and revoke, and let VS Code sign in on a computer. A token cannot list or create
// tokens, and can revoke only itself.
import { AllowComputerInputSchema, CreateAccessTokenSchema, UserSchema } from '@adlc/contracts'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { RouteOptions } from '../app.js'
import { parse } from '../errors.js'
import { allowComputer } from './computers.js'
import { createAccessToken, listAccessTokens, revokeAccessToken, type Actor } from './tokens.js'

const TokenIdSchema = UserSchema.shape.id

const actorOf = ({ me, authMethod, auditClient }: FastifyRequest): Actor => ({
  userId: me!.user.id,
  orgId: me!.organization.id,
  authMethod: authMethod!,
  client: auditClient!,
})

const sessionRequired = (reply: FastifyReply) =>
  reply.code(403).send({ error: 'session_required', message: 'Sign in to the web app to manage tokens.' })

const notFound = (reply: FastifyReply) =>
  reply.code(404).send({ error: 'not_found', message: 'There is no such token.' })

export async function tokenRoutes(app: FastifyInstance, { db }: RouteOptions): Promise<void> {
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
    const input = parse(CreateAccessTokenSchema, request.body, 'Give the token a name and a lifetime.')
    return reply.code(201).send(await createAccessToken(db, actorOf(request), input))
  })

  /** The yes to a computer. What it answers works only together with the secret of the window that asked. */
  app.post('/tokens/computers', async (request, reply) => {
    if (request.authMethod !== 'session') return sessionRequired(reply)
    if (!request.recentSignIn) {
      return reply
        .code(403)
        .send({ error: 'recent_sign_in_required', message: 'Sign in again, then allow the computer.' })
    }
    const input = parse(
      AllowComputerInputSchema,
      request.body,
      'The request of VS Code is not complete. Start again there.',
    )
    return reply.code(201).send({ code: await allowComputer(db, request.me!.user.id, input) })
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
