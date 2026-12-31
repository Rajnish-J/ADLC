// The audit log of a project. The service checks permissions, not the route.
import { AuditQuerySchema } from '@adlc/contracts'
import type { FastifyInstance } from 'fastify'
import type { RouteOptions } from '../app.js'
import { parse } from '../errors.js'
import { listProjectAudit } from './service.js'

export async function auditRoutes(app: FastifyInstance, { db }: RouteOptions): Promise<void> {
  app.get<{ Params: { key: string } }>('/projects/:key/audit', async (request) => {
    const query = parse(AuditQuerySchema, request.query, 'The filters are not valid.')
    return listProjectAudit(db, request.me!, request.params.key, query)
  })
}
