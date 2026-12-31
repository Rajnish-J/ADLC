// The MCP server the harnesses connect to. It listens on this computer only, and only while a run needs it. Every
// harness of a run gets a door of its own: an address and a secret, which stop working when the door closes.
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'
import { createMcpHandler, type McpRequestContext, type McpServer } from '@modelcontextprotocol/server'

const HOST = '127.0.0.1'
export const MCP_PATH = '/mcp'
export const HOOKS_PATH = '/hooks'
const MCP_MAX_BYTES = 1024 * 1024
/** A hook repeats what the tool was given, such as a whole file. */
const HOOK_MAX_BYTES = 10 * 1024 * 1024

export interface Door {
  /** The address of the MCP server. */
  mcpUrl: string
  /** Where the hooks of the harness report to. */
  hooksUrl: string
  /** Sent as `Authorization: Bearer <token>`. */
  token: string
  /** Tells a harness that listens for it to read the list of tools again. */
  toolsChanged(): void
  close(): Promise<void>
}

export interface DoorOptions {
  /** A new server for every request, as the protocol wants it. */
  mcpServer: (request: Pick<McpRequestContext, 'era'>) => McpServer
  /** Takes what a hook reports. What it gives back is the answer to the hook. */
  onHook?: (input: unknown) => object | undefined
}

interface OpenDoor {
  handler: ReturnType<typeof createMcpHandler>
  onHook: DoorOptions['onHook']
}

/** A request that is refused, with the status to answer. */
class Refused extends Error {
  constructor(readonly status: number) {
    super(`Refused with ${status}`)
  }
}

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex')
const quiet = () => {}

export class LoopbackServer {
  /** By the hash of their token, so that looking one up says nothing about the token. */
  private readonly doors = new Map<string, OpenDoor>()
  private listening: Promise<{ server: Server; port: number }> | null = null

  async open({ mcpServer, onHook }: DoorOptions): Promise<Door> {
    const token = randomBytes(32).toString('base64url')
    const key = hashOf(token)
    const handler = createMcpHandler(mcpServer, {
      // Requests can hold the work of the person, so nothing about them is logged.
      logger: { debug: quiet, warn: quiet },
    })
    this.doors.set(key, { handler, onHook })
    let port: number
    try {
      port = (await (this.listening ??= this.listen())).port
    } catch (error) {
      this.doors.delete(key)
      this.listening = null
      throw error
    }
    const origin = `http://${HOST}:${port}`
    return {
      mcpUrl: `${origin}${MCP_PATH}`,
      hooksUrl: `${origin}${HOOKS_PATH}`,
      token,
      toolsChanged: () => handler.notify.toolsChanged(),
      close: async () => {
        if (!this.doors.delete(key)) return
        if (this.doors.size === 0) await this.stopListening()
        await handler.close()
      },
    }
  }

  private listen(): Promise<{ server: Server; port: number }> {
    const server = createServer((request, response) => void this.serve(request, response))
    return new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, HOST, () => {
        // An open server must not keep VS Code from closing.
        server.unref()
        resolve({ server, port: (server.address() as AddressInfo).port })
      })
    })
  }

  /** Answers that are being sent still arrive. */
  private async stopListening(): Promise<void> {
    const listening = this.listening
    this.listening = null
    const open = await listening
    open?.server.close()
    open?.server.closeIdleConnections()
  }

  private async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const gone = new AbortController()
    response.once('close', () => gone.abort())
    try {
      const door = this.doorFor(request)
      if (request.url === MCP_PATH) await serveMcp(door, request, response, gone.signal)
      else if (request.url === HOOKS_PATH && door.onHook) await serveHook(door.onHook, request, response)
      else throw new Refused(404)
    } catch (error) {
      if (response.headersSent) response.destroy()
      else response.writeHead(error instanceof Refused ? error.status : 500, { connection: 'close' }).end()
    }
  }

  private doorFor({ headers, socket }: IncomingMessage): OpenDoor {
    // A web page always sends its origin, and a harness has none. The host shows a page that made its own name point
    // to this computer.
    if (headers.origin !== undefined) throw new Refused(403)
    if (headers.host !== `${HOST}:${socket.localPort}`) throw new Refused(403)
    const token = /^Bearer (\S+)$/i.exec(headers.authorization ?? '')?.[1]
    const door = token === undefined ? undefined : this.doors.get(hashOf(token))
    if (!door) throw new Refused(401)
    return door
  }
}

async function serveMcp(
  { handler }: OpenDoor,
  request: IncomingMessage,
  response: ServerResponse,
  signal: AbortSignal,
): Promise<void> {
  const method = request.method ?? 'GET'
  const hasBody = method !== 'GET' && method !== 'HEAD'
  const headers = new Headers()
  for (const [name, value] of Object.entries(request.headers)) {
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
  }
  const answer = await handler.fetch(
    new Request(`http://${request.headers.host}${MCP_PATH}`, {
      method,
      headers,
      signal,
      ...(hasBody ? { body: await bodyOf(request, MCP_MAX_BYTES) } : {}),
    }),
  )
  response.writeHead(answer.status, Object.fromEntries(answer.headers))
  if (answer.body) await pipeline(Readable.fromWeb(answer.body as ReadableStream), response)
  else response.end()
}

async function serveHook(
  onHook: (input: unknown) => object | undefined,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (request.method !== 'POST') throw new Refused(405)
  const text = await bodyOf(request, HOOK_MAX_BYTES)
  let input: unknown
  try {
    input = JSON.parse(text)
  } catch {
    throw new Refused(400)
  }
  // An empty object: the hook has no opinion on what the harness does.
  const answer = JSON.stringify(onHook(input) ?? {})
  response.writeHead(200, { 'content-type': 'application/json' }).end(answer)
}

async function bodyOf(request: IncomingMessage, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.byteLength
    if (size > maxBytes) throw new Refused(413)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}
