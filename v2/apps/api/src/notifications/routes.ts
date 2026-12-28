// The caller's own notifications. A personal access token may read them too: they are the person's, like their profile.
import { MarkNotificationsReadInputSchema } from '@adlc/contracts'
import type { FastifyInstance } from 'fastify'
import type { RouteOptions } from '../app.js'
import { notFound, parse } from '../errors.js'
import { listNotifications, markNotificationsRead } from './service.js'

export async function notificationRoutes(app: FastifyInstance, { db }: RouteOptions): Promise<void> {
  app.get('/notifications', (request) => listNotifications(db, request.me!.user.id))

  app.post('/notifications/read', async (request, reply) => {
    const { upTo } = parse(MarkNotificationsReadInputSchema, request.body, 'Give the id of the newest one seen.')
    if (!(await markNotificationsRead(db, request.me!.user.id, upTo))) throw notFound('There is no such notification.')
    return reply.code(204).send()
  })
}
