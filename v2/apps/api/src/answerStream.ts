// Answers a request with a stream of events, for what an AI model writes.
import type { FastifyReply } from 'fastify'

const HEARTBEAT_MS = 15_000

export interface StreamWork<Event> {
  /** Aborted when the caller leaves. The work stops with it. */
  controller: AbortController
  /** What is told when the work fails. Not asked when the caller left. */
  failed: (error: unknown) => Event
  heartbeatMs?: number | undefined
}

/**
 * Takes over the reply and streams what the work emits. Check the request before, so that a refusal is a normal error.
 */
export async function streamAnswer<Event>(
  reply: FastifyReply,
  { controller, failed, heartbeatMs = HEARTBEAT_MS }: StreamWork<Event>,
  work: (emit: (event: Event) => void) => Promise<void>,
): Promise<void> {
  const response = reply.raw
  const send = (text: string) => {
    if (!response.destroyed && !response.writableEnded) response.write(text)
  }
  const emit = (event: Event) => send(`data: ${JSON.stringify(event)}\n\n`)
  reply.hijack()
  response.on('close', () => controller.abort())
  if (response.destroyed) controller.abort()
  else {
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      'x-accel-buffering': 'no',
    })
    // Without this the caller hears nothing until the model says its first word, and may think that nobody is there.
    response.flushHeaders()
  }
  // Keeps proxies from closing the stream while the model thinks.
  const heartbeat = setInterval(() => send(': keep-alive\n\n'), heartbeatMs)
  try {
    await work(emit)
  } catch (error) {
    // Someone who left gets no answer, and stopping it is no failure.
    if (!controller.signal.aborted) emit(failed(error))
  } finally {
    clearInterval(heartbeat)
  }
  response.end()
}
