// The audit log of a project. The service checks permissions, not the route.
import { AuditQuerySchema } from '@adlc/contracts'
import type { FastifyInstance } from 'fastify'
import { requireUser } from '../auth/bearer.js'
import type { InternalAuthOptions } from '../auth/routes.js'
import { sendError } from '../errors.js'
import { listProjectAudit } from './service.js'

export async function auditRoutes(app: FastifyInstance, options: InternalAuthOptions): Promise<void> {
  app.setErrorHandler(sendError)
  app.addHook('onRequest', requireUser(options))

  app.get<{ Params: { key: string } }>('/projects/:key/audit', async (request, reply) => {
    const query = AuditQuerySchema.safeParse(request.query)
    if (!query.success) {
      return reply.code(400).send({ error: 'invalid_request', message: 'The filters are not valid.' })
    }
    return listProjectAudit(options.db, request.me!, request.params.key, query.data)
  })
}
