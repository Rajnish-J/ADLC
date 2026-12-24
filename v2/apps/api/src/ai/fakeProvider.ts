// A small OpenAI-compatible provider on this machine, for the tests. It is left out of the build.
import { once } from 'node:events'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface FakeRequest {
  method: string
  path: string
  headers: IncomingHttpHeaders
  /** The parsed JSON body, or null without one. */
  body: Record<string, unknown> | null
}

export type FakeHandler = (request: FakeRequest, response: ServerResponse) => void | Promise<void>

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
}

/** Answers with an event stream, writing every chunk on its own. */
export async function sendStream(response: ServerResponse, chunks: readonly string[]): Promise<void> {
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const chunk of chunks) {
    response.write(chunk)
    await new Promise((resolve) => setImmediate(resolve))
  }
  response.end()
}

export async function startFakeProvider() {
  const requests: FakeRequest[] = []
  let handler: FakeHandler = (_request, response) => sendJson(response, 404, {})
  const server = createServer(async (incoming, response) => {
    let text = ''
    for await (const chunk of incoming.setEncoding('utf8')) text += chunk
    const request = {
      method: incoming.method!,
      path: incoming.url!,
      headers: incoming.headers,
      body: text ? (JSON.parse(text) as Record<string, unknown>) : null,
    }
    requests.push(request)
    await handler(request, response)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    requests,
    /** How the next requests are answered. */
    answer(next: FakeHandler) {
      handler = next
    },
    async close() {
      server.closeAllConnections()
      server.close()
    },
  }
}
