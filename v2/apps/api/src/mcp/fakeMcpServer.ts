// A small MCP server on this machine, for the tests. It speaks the older protocol with sessions, which most servers still
// do, and a test decides how each request is answered. It is left out of the build.
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface FakeTool {
  name: string
  title?: string
  description?: string
  annotations?: { readOnlyHint?: boolean }
  /** What a call gives back. Without it, the arguments as text. */
  run?: (args: Record<string, unknown>) => object | Promise<object>
}

export interface SeenRequest {
  httpMethod: string
  /** Of the protocol, such as `tools/call`. */
  method: string | null
  id: number | undefined
  headers: IncomingHttpHeaders
}

const nothing: (request: SeenRequest, response: ServerResponse) => boolean = () => false
const text = (value: string) => ({ content: [{ type: 'text', text: value }] })

export async function startFakeMcp() {
  const seen: SeenRequest[] = []
  const sessions = new Set<string>()
  const fake = {
    url: '',
    seen,
    tools: [] as FakeTool[],
    /** Answers a request instead of the server. False leaves it to the server. */
    instead: nothing,
    /** As if the server was started again. */
    forgetSessions: () => sessions.clear(),
    sessions,
    count: (method: string) => seen.filter((request) => request.method === method).length,
    reset() {
      seen.length = 0
      sessions.clear()
      fake.tools = [
        { name: 'echo', title: 'Echo', description: 'Says it again.', annotations: { readOnlyHint: true } },
        { name: 'write', description: 'Changes something.' },
      ]
      fake.instead = nothing
    },
    async close() {
      server.closeAllConnections()
      server.close()
    },
  }

  async function answer(method: string, params: Record<string, unknown>): Promise<object | null> {
    if (method === 'initialize') {
      return { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } }
    }
    if (method === 'tools/list') {
      return { tools: fake.tools.map((tool) => ({ inputSchema: { type: 'object' }, ...tool })) }
    }
    if (method === 'tools/call') {
      const tool = fake.tools.find(({ name }) => name === params.name)
      if (!tool) return null
      const args = (params.arguments ?? {}) as Record<string, unknown>
      return tool.run ? tool.run(args) : text(JSON.stringify(args))
    }
    return null
  }

  const server = createServer(async (incoming, response) => {
    let body = ''
    for await (const chunk of incoming.setEncoding('utf8')) body += chunk
    const message = (body ? JSON.parse(body) : {}) as { id?: number; method?: string; params?: Record<string, unknown> }
    const request = {
      httpMethod: incoming.method!,
      method: message.method ?? null,
      id: message.id,
      headers: incoming.headers,
    }
    seen.push(request)
    if (fake.instead(request, response)) return
    const session = incoming.headers['mcp-session-id']
    if (incoming.method === 'DELETE') {
      sessions.delete(String(session))
      return void response.writeHead(200).end()
    }
    if (message.method === 'initialize') {
      const id = randomUUID()
      sessions.add(id)
      response.setHeader('mcp-session-id', id)
    } else if (message.method !== 'server/discover' && !sessions.has(String(session))) {
      return void response.writeHead(404).end('Session not found')
    }
    if (message.id === undefined) return void response.writeHead(202).end()
    const result = await answer(message.method ?? '', message.params ?? {})
    const reply = result ? { result } : { error: { code: -32601, message: 'Method not found' } }
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...reply }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`
  fake.reset()
  return fake
}
