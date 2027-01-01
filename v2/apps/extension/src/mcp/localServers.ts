// The MCP servers of the organization that are a command on this computer. Only VS Code starts them: in a trusted folder,
// and after a yes to the exact command (ADR 0017). This is not the server in server.ts, through which ADLC offers its own
// tools to the coding agents.
import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { McpServer } from '@adlc/contracts'
import { redactText } from '@adlc/core'
import { Client, type CallToolResult, type Tool } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { visible } from '../debug/desk.js'
import { taskkill } from '../debug/process.js'
import { findProgram } from '../security/programs.js'

export const AGREED_KEY = 'adlc.agreedMcpCommands'
const AGREED_MAX = 50
const VALUES_KEY = 'adlc.mcpValues'
const CALL_MS = 60_000
/** The first start can download the program. */
const START_MS = 60_000
const SAID_MAX = 300

/** Why a server cannot be used. Its message is for the person, without the values of variables. */
export class LocalServerProblem extends Error {}

/** What the person is asked before a command runs. */
export interface StartQuestion {
  name: string
  /** All of it, as it will run. */
  command: string
  folder: string
  envNames: string[]
}

export interface LocalServersDeps {
  /** The open folder. Null without one, or when the person does not trust it. */
  root: () => string | null
  /** The address of the platform that the servers come from. */
  platform: () => string
  /** Of this workspace. */
  memento: { get(key: string): unknown; update(key: string, value: unknown): PromiseLike<void> }
  /** Of this computer, encrypted by VS Code. */
  secrets: {
    get(key: string): PromiseLike<string | undefined>
    store(key: string, value: string): PromiseLike<void>
    delete(key: string): PromiseLike<void>
  }
  confirm: (question: StartQuestion) => Promise<boolean>
  /** The value of an environment variable. Undefined when the person does not give one. */
  askValue: (server: string, name: string) => Promise<string | undefined>
  /** For tests. */
  limits?: { startMs?: number; callMs?: number }
}

export interface LocalServer {
  tools: Tool[]
  call(tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<CallToolResult>
  close(): Promise<void>
}

const hashOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** A command as a person reads it. A word with a space or a quote in it is put in quotes. */
const lineOf = (words: readonly string[]) =>
  visible(words.map((word) => (/^[\w@%+=:,./\\-]+$/.test(word) ? word : JSON.stringify(word))).join(' '))

export class LocalMcpServers {
  private readonly open = new Set<LocalServer>()
  private isClosed = false

  constructor(private readonly deps: LocalServersDeps) {}

  /** Starts a server and lists its tools. The caller closes it. Throws `LocalServerProblem`. */
  async start(server: McpServer, signal?: AbortSignal): Promise<LocalServer> {
    const { command, args, envNames, name } = server
    if (server.transport !== 'stdio' || command === null) {
      throw new LocalServerProblem(`${name} is a remote server. The platform connects to it.`)
    }
    if (!server.enabled) throw new LocalServerProblem(`${name} is switched off.`)
    const root = this.trusted()
    // Never a program of the folder: a coding agent could have put it there.
    const program = isAbsolute(command) ? command : await findProgram(command, root)
    if (!program) {
      throw new LocalServerProblem(
        `${visible(command)} was not found. Install it, and start VS Code again if it was just installed.`,
      )
    }
    await this.agree(server, root, [program, ...args])
    const values = await this.valuesOf(server, envNames)
    signal?.throwIfAborted()
    // Both may have changed while the person was asked.
    if (this.isClosed || this.trusted() !== root) throw new LocalServerProblem('The folder was closed.')
    return this.run({ command: program, args, env: values, cwd: root }, signal)
  }

  /** Forgets the values of the variables of a server, so that the person is asked again. */
  async forgetValues(server: McpServer): Promise<void> {
    await this.deps.secrets.delete(this.valuesKey(server))
  }

  async dispose(): Promise<void> {
    this.isClosed = true
    await Promise.all([...this.open].map((server) => server.close()))
  }

  private trusted(): string {
    const root = this.deps.root()
    if (root === null) throw new LocalServerProblem('A local MCP server starts only in a folder that you trust.')
    return root
  }

  /** Asks the person, unless they agreed to exactly this before, in this folder. */
  private async agree({ id, name, envNames }: McpServer, root: string, words: string[]): Promise<void> {
    const { memento, confirm, platform } = this.deps
    const key = hashOf([platform(), id, root, words, envNames])
    const stored = memento.get(AGREED_KEY)
    const known = Array.isArray(stored) ? stored.filter((one): one is string => typeof one === 'string') : []
    if (known.includes(key)) return
    if (!(await confirm({ name: visible(name), command: lineOf(words), folder: visible(root), envNames }))) {
      throw new LocalServerProblem('You did not agree to run this command, so it did not run.')
    }
    await memento.update(AGREED_KEY, [...known, key].slice(-AGREED_MAX))
  }

  private valuesKey = ({ id }: McpServer) => `${VALUES_KEY}:${hashOf([this.deps.platform(), id])}`

  /** The values of its variables. The person gives each once, and they stay on this computer. */
  private async valuesOf(server: McpServer, names: readonly string[]): Promise<Record<string, string>> {
    if (names.length === 0) return {}
    const { secrets, askValue } = this.deps
    const key = this.valuesKey(server)
    const known = new Map(Object.entries(JSON.parse((await secrets.get(key)) ?? '{}') as Record<string, string>))
    const missing = names.filter((name) => !known.has(name))
    for (const name of missing) {
      const value = await askValue(visible(server.name), name)
      if (!value) throw new LocalServerProblem(`${server.name} needs a value for ${name}.`)
      known.set(name, value)
    }
    if (missing.length > 0) await secrets.store(key, JSON.stringify(Object.fromEntries(known)))
    return Object.fromEntries(names.map((name) => [name, known.get(name)!]))
  }

  private async run(
    launch: { command: string; args: string[]; env: Record<string, string>; cwd: string },
    signal: AbortSignal | undefined,
  ): Promise<LocalServer> {
    const { startMs = START_MS, callMs = CALL_MS } = this.deps.limits ?? {}
    // It gets only what every program needs, and the variables it asked for: not the other secrets of this computer.
    const transport = new StdioClientTransport({ ...launch, stderr: 'pipe' })
    let said = ''
    transport.stderr?.on('data', (chunk: Buffer) => (said = (said + chunk.toString('utf8')).slice(-4_000)))
    const client = new Client({ name: 'adlc-vscode', version: '1.0.0' })
    const closed = new Promise<never>((_resolve, reject) => {
      client.onclose = () => reject(new LocalServerProblem('The server ended.'))
    })
    closed.catch(() => {})
    const close = async () => {
      this.open.delete(server)
      const { pid } = transport
      // Windows would end only the program itself, and not what it started, such as the server behind npx.
      if (pid !== null && process.platform === 'win32') await taskkill(pid, process.env)
      await client.close()
    }
    const server: LocalServer = {
      tools: [],
      call: async (name, args, stop) => {
        const options = { timeout: callMs, maxTotalTimeout: callMs, ...(stop ? { signal: stop } : {}) }
        return Promise.race([client.callTool({ name, arguments: args }, options), closed])
      },
      close,
    }
    this.open.add(server)
    const limit = AbortSignal.any([AbortSignal.timeout(startMs), ...(signal ? [signal] : [])])
    const stopped = new Promise<never>((_resolve, reject) =>
      limit.addEventListener('abort', () => reject(limit.reason as Error), { once: true }),
    )
    stopped.catch(() => {})
    try {
      const ready = client
        .connect(transport, { timeout: startMs })
        .then(() => client.listTools({}, { timeout: startMs, signal: limit }))
      server.tools = (await Promise.race([ready, closed, stopped])).tools
      return server
    } catch {
      await close()
      signal?.throwIfAborted()
      const last = redactText(said, Object.values(launch.env))?.replace(/\s+/g, ' ').trim().slice(-SAID_MAX)
      const why = limit.aborted ? 'The server did not answer in time.' : 'The server did not start.'
      throw new LocalServerProblem(last ? `${why} It wrote: ${visible(last)}` : why)
    }
  }
}
