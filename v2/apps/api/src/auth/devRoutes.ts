// Dev mode only (ADR 0006, Dev bypass): sign in as a seeded user, without a provider. The session it creates is an
// ordinary one, so bearers are checked the same way in both modes.
import { DevSignInCallSchema } from '@adlc/contracts'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { users } from '../db/schema.js'
import { SEEDED_USER_EMAILS } from '../db/seed.js'
import { describeFailure } from '../errors.js'
import { requireWebApp, type InternalAuthOptions } from './routes.js'
import { startSession } from './sessions.js'

const isSeeded = () => and(inArray(users.email, [...SEEDED_USER_EMAILS]), isNull(users.deletedAt))

export async function devAuthRoutes(app: FastifyInstance, options: InternalAuthOptions): Promise<void> {
  const { db } = options
  app.addHook('onRequest', requireWebApp(options))
  app.setErrorHandler((error, _request, reply) => {
    console.error('Dev sign-in failed:', describeFailure(error))
    return reply.code(502).send({ error: 'sign_in_failed', message: 'Sign-in is not available right now.' })
  })

  app.get('/internal/auth/dev-users', async () => ({
    users: await db
      .select({ id: users.id, email: users.email, displayName: users.displayName, orgRole: users.orgRole })
      .from(users)
      .where(isSeeded())
      .orderBy(asc(users.email)),
  }))

  app.post('/internal/auth/dev-sign-in', async (request, reply) => {
    const body = DevSignInCallSchema.safeParse(request.body)
    if (!body.success) {
      return reply.code(400).send({ error: 'invalid_request', message: 'The sign-in details are not valid.' })
    }
    const { userId, previousSid } = body.data
    const [user] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), isSeeded()))
    if (!user) {
      return reply.code(403).send({ error: 'signup_not_allowed', message: 'Dev mode signs in seeded users only.' })
    }
    const details = { provider: 'dev', outcome: 'returning' } as const
    return { userId, sessionId: await startSession(db, userId, details, previousSid) }
  })
}
