// The open connections to remote MCP servers. A connection is made when it is first needed, used again, and closed when
// nobody used it for a while or the server was changed. A server that hangs or fails costs a short time and gives a short
// reason: it never stops an answer. Nothing here knows about permissions.
import {
  Client,
  ProtocolError,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  StreamableHTTPClientTransport,
  type JsonSchemaValidator,
} from '@modelcontextprotocol/client'
import { redactSecrets } from '@adlc/core'
import type { mcpServers } from '../db/schema.js'
import { AddressRefused } from '../net/addresses.js'
import { guardedFetch, type GuardOptions } from '../net/guardedFetch.js'
import type { CredentialBinding, CredentialCipher } from '../repos/cipher.js'
import { resultText, toRemoteTools, type ListedTool, type RemoteTool } from '@adlc/code/mcp-tools'

export type McpServerRow = typeof mcpServers.$inferSelect

export const mcpBinding = (rowId: string): CredentialBinding => ({ table: 'mcp_servers', rowId })

export interface McpLimits {
  connectMs: number
  listMs: number
  callMs: number
  /** A connection that nobody used for this long is closed. */
  idleMs: number
  /** How long a server is left alone after a failure. */
  pauseMs: number
  /** How old the list of tools may be. */
  listAgeMs: number
  /** Of one answer. */
  maxBytes: number
}

const LIMITS: McpLimits = {
  connectMs: 20_000,
  listMs: 15_000,
  callMs: 60_000,
  idleMs: 300_000,
  pauseMs: 30_000,
  listAgeMs: 300_000,
  maxBytes: 5_000_000,
}
const MAX_PROBLEM = 300
const FAREWELL_MS = 2_000

/** Its message is for the person and the model. It holds no credential. */
export class McpProblem extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'McpProblem'
  }
}

/** The connection works, but one of the tools takes too long. */
class SlowTool extends McpProblem {}

export interface ConnectionOptions {
  /** Null without REPO_CREDENTIAL_KEY: a server with credentials cannot be used then. */
  cipher: CredentialCipher | null
  /** For tests, which have their server on this computer. */
  allowPrivate?: boolean
  limits?: Partial<McpLimits>
  /** For tests. */
  resolve?: GuardOptions['resolve']
}

interface Open {
  client: Client
  transport: StreamableHTTPClientTransport
  listed: ListedTool[]
  listedAt: number
}

interface Link {
  /** Takes the credentials out of a text. */
  clean: (text: string) => string
  /** Ends everything that is under way. */
  gone: AbortController
}

interface Entry extends Link {
  /** Changes with the address and with the credentials. */
  key: string
  opening: Promise<Open>
  lastUsed: number
  calls: number
}

const keyOf = ({ url, credentialsEnc }: McpServerRow) => `${url}\n${credentialsEnc ?? ''}`

/** Takes the credentials out of a text, also without the `Bearer` and as base64 or part of an address. */
function cleaner(headers: Record<string, string>): (text: string) => string {
  const values = Object.values(headers).flatMap((value) => [value, value.replace(/^\S+\s+/, '')])
  const secrets = [
    ...new Set(values.flatMap((value) => [value, Buffer.from(value).toString('base64'), encodeURIComponent(value)])),
  ]
    .filter(Boolean)
    // A long one first: it can contain a shorter one.
    .sort((a, b) => b.length - a.length)
  return (text) => secrets.reduce((cleaned, secret) => cleaned.replaceAll(secret, '[removed]'), text)
}

const seconds = (ms: number) => (ms < 2_000 ? '1 second' : `${Math.round(ms / 1000)} seconds`)

async function close({ opening, gone }: Entry): Promise<void> {
  const open = opening.then(
    async ({ client, transport }) => {
      // Tells the server, which may be gone.
      const limit = new Promise((resolve) => setTimeout(resolve, FAREWELL_MS).unref())
      await Promise.race([transport.terminateSession().catch(() => {}), limit])
      await client.close()
    },
    () => {},
  )
  gone.abort(new McpProblem('The connection was closed.'))
  await open.catch(() => {})
}

/** Stops reading an answer that is too long. */
function limitBody(response: Response, maxBytes: number): Response {
  if (!response.body) return response
  let size = 0
  const counted = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength
        if (size > maxBytes) controller.error(new McpProblem('The server sent too much.'))
        else controller.enqueue(chunk)
      },
    }),
  )
  return new Response(counted, response)
}

export class McpConnections {
  private readonly entries = new Map<string, Entry>()
  private readonly failures = new Map<string, { key: string; at: number; problem: string }>()
  private readonly limits: McpLimits
  private readonly sweep: NodeJS.Timeout

  constructor(private readonly options: ConnectionOptions) {
    this.limits = { ...LIMITS, ...options.limits }
    this.sweep = setInterval(() => this.closeIdle(), Math.max(10, this.limits.idleMs / 10))
    this.sweep.unref()
  }

  /** How many servers are connected. */
  get size(): number {
    return this.entries.size
  }

  /** The tools of a server. Throws `McpProblem` when there are none to be had. */
  async tools(server: McpServerRow, signal?: AbortSignal): Promise<RemoteTool[]> {
    return this.use(server, signal, async (open, entry) => {
      if (Date.now() - open.listedAt > this.limits.listAgeMs) {
        // Only one caller asks again. The others take the list that there is.
        open.listedAt = Date.now()
        open.listed = await this.list(open.client, entry)
      }
      return toRemoteTools(server, open.listed)
    })
  }

  /** Calls a tool by the name that the server gave it. A failure of the tool itself comes back as its text. */
  async call(
    server: McpServerRow,
    tool: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ text: string; isError: boolean }> {
    return this.use(server, signal, async ({ client }, { clean, gone }) => {
      const { callMs } = this.limits
      const stop = AbortSignal.any([gone.signal, ...(signal ? [signal] : [])])
      const options = { timeout: callMs, maxTotalTimeout: callMs, signal: stop }
      const result = await client.callTool({ name: tool, arguments: args }, options).catch((error: unknown) => {
        gone.signal.throwIfAborted()
        if (isTimeout(error)) throw new SlowTool(`The tool did not finish within ${seconds(callMs)}.`)
        throw error
      })
      return { text: resultText(result, clean), isError: result.isError === true }
    })
  }

  /** Connects to a server now, whatever happened before, and gives its tools. What uses the server is not disturbed. */
  async test(server: McpServerRow): Promise<RemoteTool[]> {
    const entry = this.connect(server)
    try {
      const { listed } = await entry.opening
      this.failures.delete(server.id)
      // The next use reads the tools again.
      if (this.entries.get(server.id)?.calls === 0) void this.drop(server)
      return toRemoteTools(server, listed)
    } finally {
      void close(entry)
    }
  }

  /** After a server was changed or removed. */
  close(server: { id: string }): void {
    this.failures.delete(server.id)
    void this.drop(server)
  }

  /** When the API stops. */
  async stop(): Promise<void> {
    clearInterval(this.sweep)
    await Promise.all([...this.entries.keys()].map((id) => this.drop({ id })))
  }

  private async drop(server: { id: string }): Promise<void> {
    const entry = this.entries.get(server.id)
    if (!entry) return
    this.entries.delete(server.id)
    await close(entry)
  }

  private closeIdle(): void {
    const before = Date.now() - this.limits.idleMs
    for (const [id, { lastUsed, calls }] of this.entries) if (calls === 0 && lastUsed < before) void this.drop({ id })
  }

  /** Does something with the connection of a server, and decides what a failure means for the next use. */
  private async use<T>(
    server: McpServerRow,
    signal: AbortSignal | undefined,
    work: (open: Open, entry: Entry) => Promise<T>,
    isRetry = false,
  ): Promise<T> {
    const entry = this.entryFor(server)
    const isCurrent = () => this.entries.get(server.id) === entry
    let isOpen = false
    entry.calls++
    try {
      const open = await unlessStopped(entry.opening, signal)
      isOpen = true
      return await work(open, entry)
    } catch (error) {
      signal?.throwIfAborted()
      if (isOpen && !isRetry && error instanceof SdkHttpError && error.status === 404) {
        // The server was started again and does not know this connection any more. It did not do what it was asked.
        if (isCurrent()) void this.drop(server)
        return await this.use(server, signal, work, true)
      }
      const problem = this.describe(error, entry.clean)
      if (error instanceof SlowTool) {
        // The next use finds out whether the whole server hangs.
        if (isCurrent() && entry.calls === 1) void this.drop(server)
      } else if (!(error instanceof ProtocolError) && isCurrent()) {
        this.failures.set(server.id, { key: entry.key, at: Date.now(), problem })
        void this.drop(server)
      }
      throw new McpProblem(problem)
    } finally {
      entry.calls--
      entry.lastUsed = Date.now()
    }
  }

  /** The connection of a server as it is stored now. Another one of the same server is closed. */
  private entryFor(server: McpServerRow): Entry {
    const key = keyOf(server)
    const existing = this.entries.get(server.id)
    if (existing?.key === key) return existing
    void this.drop(server)
    const failure = this.failures.get(server.id)
    if (failure?.key === key && Date.now() - failure.at < this.limits.pauseMs) throw new McpProblem(failure.problem)
    this.failures.delete(server.id)
    const entry = this.connect(server)
    this.entries.set(server.id, entry)
    return entry
  }

  private connect(server: McpServerRow): Entry {
    const headers = this.headersOf(server)
    const link: Link = { clean: cleaner(headers), gone: new AbortController() }
    const opening = this.open(server.url!, headers, link).catch((error: unknown) => {
      throw new McpProblem(this.describe(error, link.clean))
    })
    // Nobody may be waiting any more when it fails.
    opening.catch(() => {})
    return { ...link, key: keyOf(server), lastUsed: Date.now(), calls: 0, opening }
  }

  private headersOf({ id, credentialsEnc }: McpServerRow): Record<string, string> {
    if (!credentialsEnc) return {}
    try {
      return JSON.parse(this.options.cipher!.decrypt(credentialsEnc, mcpBinding(id))) as Record<string, string>
    } catch {
      // REPO_CREDENTIAL_KEY is missing, or has changed since they were stored.
      throw new McpProblem('The stored credentials cannot be read. An administrator has to enter them again.')
    }
  }

  private async open(address: string, headers: Record<string, string>, link: Link): Promise<Open> {
    const { allowPrivate = false, resolve } = this.options
    const { connectMs, maxBytes } = this.limits
    const client = new Client(
      { name: 'adlc', version: '1.0.0' },
      {
        // Older servers do not know how to answer the newest version of the protocol.
        versionNegotiation: { mode: 'auto', probe: { timeoutMs: connectMs / 2, maxRetries: 0 } },
        // It would run code made from a schema of the server. The result is only text for a model, so nothing needs it.
        jsonSchemaValidator: {
          getValidator: <T>() => ((input: unknown) => ({ valid: true, data: input })) as JsonSchemaValidator<T>,
        },
      },
    )
    const transport = new StreamableHTTPClientTransport(new URL(address), {
      requestInit: { headers },
      fetch: async (url, init) => {
        // A stream that only waits for news would keep a connection open. The list of tools is read again instead.
        if (init?.method === 'GET' && !new Headers(init.headers).has('last-event-id'))
          return new Response(null, { status: 405 })
        const options = { allowPrivate, ...(resolve ? { resolve } : {}) }
        return limitBody(await guardedFetch(url, init, options), maxBytes)
      },
    })
    try {
      const signal = AbortSignal.any([link.gone.signal, AbortSignal.timeout(connectMs)])
      await unlessStopped(client.connect(transport, { timeout: connectMs, signal }), signal).catch((error: unknown) => {
        if (isTimeout(error)) throw new McpProblem(`The server did not answer within ${seconds(connectMs)}.`)
        throw error
      })
      return { client, transport, listed: await this.list(client, link), listedAt: Date.now() }
    } catch (error) {
      void client.close().catch(() => {})
      throw error
    }
  }

  private async list(client: Client, { gone, clean }: Link): Promise<ListedTool[]> {
    const { listMs } = this.limits
    const signal = AbortSignal.any([gone.signal, AbortSignal.timeout(listMs)])
    try {
      const { tools } = await unlessStopped(client.listTools({}, { timeout: listMs, signal }), signal)
      // A server could repeat what it was sent, and this goes to a model.
      return JSON.parse(clean(JSON.stringify(tools))) as ListedTool[]
    } catch (error) {
      if (isTimeout(error)) throw new McpProblem(`The server did not list its tools within ${seconds(listMs)}.`)
      throw error
    }
  }

  /** A short reason, without credentials and without the address of anything. */
  private describe(error: unknown, clean: (text: string) => string): string {
    const causes: unknown[] = []
    for (let cause = error; cause && causes.length < 5; cause = (cause as { cause?: unknown }).cause) causes.push(cause)
    for (const cause of causes) {
      if (cause instanceof McpProblem || cause instanceof AddressRefused) return cause.message
      if (cause instanceof SdkHttpError) return httpProblem(cause.status)
      if (cause instanceof ProtocolError) {
        const said = redactSecrets(clean(cause.message)).replace(/\s+/g, ' ').trim().slice(0, MAX_PROBLEM)
        return said ? `The server answered: ${said}` : 'The server answered with an error.'
      }
      if (isTimeout(cause)) return 'The server did not answer in time.'
      const code = (cause as { code?: unknown }).code
      if (typeof code === 'string' && NETWORK_PROBLEMS[code]) return NETWORK_PROBLEMS[code]
      if (typeof code === 'string' && /CERT|SSL|TLS/.test(code)) return 'The certificate of the server is not valid.'
    }
    return 'The server did not give an answer that could be used.'
  }
}

const NETWORK_PROBLEMS: Record<string, string> = {
  ENOTFOUND: 'There is no server with this name.',
  EAI_AGAIN: 'The name of the server could not be looked up.',
  ECONNREFUSED: 'The server refused the connection.',
  ECONNRESET: 'The server closed the connection.',
  EHOSTUNREACH: 'The server could not be reached.',
  ENETUNREACH: 'The server could not be reached.',
  ETIMEDOUT: 'The server could not be reached.',
  [SdkErrorCode.ConnectionClosed]: 'The connection was closed.',
}

function httpProblem(status: number): string {
  if (status === 401 || status === 403) return `The server refused the credentials (${status}).`
  if (status === 404 || status === 405) return `There is no MCP server at this address (${status}).`
  if (status === 429) return 'The server says that there were too many requests (429).'
  return `The server answered with the status ${status}.`
}

const isTimeout = (error: unknown) =>
  (error instanceof SdkError && error.code === SdkErrorCode.RequestTimeout) ||
  (error instanceof DOMException && error.name === 'TimeoutError')

/** Stops waiting when the signal says so, also for something that does not listen to it. */
function unlessStopped<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason as Error)
    if (signal.aborted) return stop()
    signal.addEventListener('abort', stop, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}
