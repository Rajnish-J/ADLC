// Live events over Server-Sent Events.
import type { ServerResponse } from 'node:http'
import { PLATFORM_EVENT, type PlatformEvent } from '@adlc/contracts'
import type { FastifyInstance } from 'fastify'
import { canViewProject } from '../auth/access.js'
import { currentCaller } from '../auth/bearer.js'
import type { Db } from '../db/client.js'
import { describeFailure } from '../errors.js'
import type { EventBus } from './bus.js'

const HEARTBEAT_MS = 15_000
/** A client this far behind is disconnected. It loads everything again when it reconnects. */
const MAX_UNSENT_BYTES = 64 * 1024

export interface EventRouteOptions {
  db: Db
  bus: EventBus
  heartbeatMs?: number | undefined
}

export async function eventRoutes(app: FastifyInstance, options: EventRouteOptions): Promise<void> {
  const { db, bus, heartbeatMs = HEARTBEAT_MS } = options
  const openStreams = new Set<ServerResponse>()
  // Streams never finish on their own, so closing the server would wait for them.
  app.addHook('preClose', async () => openStreams.forEach((response) => response.end()))

  // No HEAD route: it would open a stream too.
  app.get('/events', { exposeHeadRoute: false }, async (request, reply) => {
    reply.hijack()
    const response = reply.raw
    // The caller can leave while the bearer is checked.
    if (response.destroyed || request.raw.socket.destroyed) return

    let open = true
    const end = () => response.end()
    const write = (text: string) => {
      response.write(text)
      if (response.writableLength > MAX_UNSENT_BYTES) response.destroy()
    }
    const send = (event: PlatformEvent) => write(`event: ${PLATFORM_EVENT}\ndata: ${JSON.stringify(event)}\n\n`)

    // One thing at a time, so that events arrive in the order they were published.
    let queue = Promise.resolve()
    const enqueue = (work: () => Promise<void>) => {
      queue = queue
        .then(() => (open ? work() : undefined))
        .catch((error: unknown) => {
          // Skipping an event would leave the client with old data, so it has to reconnect.
          request.log.error({ failure: describeFailure(error) }, 'Live events failed')
          end()
        })
    }

    // The database is asked every time: a session, token, role or membership can end while the stream is open.
    const unsubscribe = bus.subscribe((item) => {
      if (item.projectId !== undefined && item.orgId !== request.me!.organization.id) return
      if (item.userId !== undefined && item.userId !== request.me!.user.id) return
      enqueue(async () => {
        const me = await currentCaller(db, request)
        if (!me) return void end()
        const isForThem = item.projectId === undefined || (await canViewProject(db, me, item.projectId))
        if (isForThem && open) send(item.event)
      })
    })
    // Also keeps proxies from closing a quiet stream.
    const heartbeat = setInterval(() => {
      enqueue(async () => {
        if (!(await currentCaller(db, request))) end()
        else if (open) write(': keep-alive\n\n')
      })
    }, heartbeatMs)
    openStreams.add(reply.raw)
    response.on('close', () => {
      open = false
      clearInterval(heartbeat)
      unsubscribe()
      openStreams.delete(reply.raw)
    })

    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      // The stream takes the whole connection, so that ending it lets the server close.
      connection: 'close',
      'x-accel-buffering': 'no',
    })
    send({ type: 'ready' })
  })
}
