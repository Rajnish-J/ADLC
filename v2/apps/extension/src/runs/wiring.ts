// Tells a harness about the MCP server of a run, in the settings files it reads in the folder, and takes that out again
// after the run. A file that git tracks is never touched. Then, and when a file cannot be changed safely, the harness
// works with step files instead.
import type { Door } from '../mcp/server.js'
import { GUARDED_TOOLS, HOOK_EVENTS } from '../mcp/hooks.js'
import { SERVER_NAME } from '../mcp/tools.js'
import { withBlock, withoutBlock } from './block.js'
import { partialOf, type WorkFolder } from './folder.js'
import type { GitFiles } from './git.js'

export const MCP_JSON = '.mcp.json'
export const CLAUDE_SETTINGS = '.claude/settings.local.json'
export const CODEX_CONFIG = '.codex/config.toml'

/** What a harness has to know to get in. */
export type WiredDoor = Pick<Door, 'mcpUrl' | 'hooksUrl' | 'token'>

/** The harnesses that are told in a file. */
export type WiredHarness = 'claude-code' | 'codex'
const FILES: Record<WiredHarness, readonly string[]> = {
  'claude-code': [MCP_JSON, CLAUDE_SETTINGS],
  codex: [CODEX_CONFIG],
}

/** A file this extension changed. Only this is kept over a restart: never what was in it. */
export interface ChangedConfig {
  path: string
  /** False when the extension created it. */
  existed: boolean
}
export interface ChangedConfigStore {
  get(): ChangedConfig[]
  set(files: ChangedConfig[]): Promise<void>
}

/** Why the settings of a harness were left alone. Its message is for the person. */
export class WiringProblem extends Error {}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
/** The only addresses this extension writes. */
const isOurUrl = (value: unknown) => typeof value === 'string' && /^http:\/\/127\.0\.0\.1:\d+\/(mcp|hooks)$/.test(value)

/** How long a harness waits for a tool. The tools answer within a minute. */
const TOOL_TIMEOUT_S = 120
const HOOK_TIMEOUT_S = 5

export class Wiring {
  /** What was in the files, to put it back exactly. */
  private readonly changes = new Map<string, { before: string | null; written: string }>()

  constructor(
    private readonly folder: WorkFolder,
    private readonly git: GitFiles,
    private readonly store: ChangedConfigStore,
  ) {}

  /** Throws a WiringProblem, with nothing changed, when the harness has to work with step files. */
  async add(harness: WiredHarness, door: WiredDoor): Promise<void> {
    // Left by an earlier start of VS Code. It must not be taken for what the person had.
    if (this.changes.size === 0 && this.store.get().length > 0) await this.remove()
    const paths = FILES[harness]
    const texts: { path: string; before: string | null; written: string }[] = []
    for (const path of paths) {
      if (await this.git.isTracked(path)) throw new WiringProblem(`${path} is in the repository.`)
      const before = await this.folder.read(path).catch(() => {
        throw new WiringProblem(`${path} cannot be read.`)
      })
      texts.push({ path, before, written: withOurs(path, before, door) })
    }
    // Remembered first, so that a crash right after leaves nothing unknown behind.
    const known = this.store.get().filter(({ path }) => !paths.includes(path))
    const kept = this.store.get().filter(({ path }) => paths.includes(path))
    const now = texts.map(
      ({ path, before }) => kept.find((file) => file.path === path) ?? { path, existed: before !== null },
    )
    await this.store.set([...known, ...now])
    // Also the file that is there for a moment while one is replaced.
    await this.git.exclude(this.store.get().flatMap(({ path }) => [path, partialOf(path)]))
    try {
      for (const { path, before, written } of texts) {
        await this.folder.write(path, written)
        this.changes.set(path, { before: this.changes.get(path)?.before ?? before, written })
      }
    } catch {
      await this.remove()
      throw new WiringProblem(`${paths.join(' and ')} cannot be written.`)
    }
  }

  /** Takes everything out again, also what an earlier start of VS Code left. A file that resists stays known. */
  async remove(): Promise<void> {
    if (this.store.get().length === 0) return
    const left: ChangedConfig[] = []
    for (const file of this.store.get()) {
      try {
        await this.restore(file)
      } catch {
        left.push(file)
      }
    }
    await this.store.set(left)
    if (left.length === 0) await this.git.includeAgain()
  }

  private async restore({ path, existed }: ChangedConfig): Promise<void> {
    const now = await this.folder.read(path)
    const change = this.changes.get(path)
    const text = now === null ? null : now === change?.written ? change.before : withoutOurs(path, now, existed)
    if (text === null) {
      if (now !== null) await this.folder.remove(path)
      const parent = path.split('/').slice(0, -1).join('/')
      if (parent && !existed) await this.folder.removeIfEmpty(parent)
    } else if (text !== now) await this.folder.write(path, text)
    this.changes.delete(path)
  }
}

function withOurs(path: string, before: string | null, door: WiredDoor): string {
  if (path === CODEX_CONFIG) return withCodexServer(before ?? '', door)
  const settings = parseSettings(path, before)
  if (path === MCP_JSON) addServer(settings, door)
  else addClaudeSettings(settings, door)
  return format(settings, before)
}

/** Null when nothing is left of a file the extension created. */
function withoutOurs(path: string, now: string, existed: boolean): string | null {
  if (path === CODEX_CONFIG) {
    const text = withoutBlock(now)
    return text.trim() || existed ? text : null
  }
  const settings = parseSettings(path, now)
  const isChanged = path === MCP_JSON ? removeServer(settings) : removeClaudeSettings(settings)
  if (!existed && Object.keys(settings).length === 0) return null
  return isChanged ? format(settings, now) : now
}

function parseSettings(path: string, text: string | null): Json {
  if (!text?.trim()) return {}
  let settings: unknown
  try {
    settings = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    settings = null
  }
  if (!isObject(settings)) throw new WiringProblem(`${path} is not valid JSON.`)
  return settings
}

/** With the indentation and the line ends of the text before. */
function format(settings: Json, before: string | null): string {
  const indent = /^[ \t]+(?=")/m.exec(before ?? '')?.[0] ?? '  '
  const text = `${JSON.stringify(settings, null, indent)}\n`
  return before?.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text
}

/** The object of a setting, made when it is missing. */
function objectIn(settings: Json, name: string, path: string): Json {
  const value = (settings[name] ??= {})
  if (!isObject(value)) throw new WiringProblem(`${name} in ${path} is not an object.`)
  return value
}

const bearer = ({ token }: WiredDoor) => ({ Authorization: `Bearer ${token}` })

function addServer(settings: Json, door: WiredDoor): void {
  const servers = objectIn(settings, 'mcpServers', MCP_JSON)
  const present = servers[SERVER_NAME]
  if (present !== undefined && !(isObject(present) && isOurUrl(present.url))) {
    throw new WiringProblem(`${MCP_JSON} has another server named ${SERVER_NAME}.`)
  }
  servers[SERVER_NAME] = { type: 'http', url: door.mcpUrl, headers: bearer(door), timeout: TOOL_TIMEOUT_S * 1_000 }
}

function removeServer(settings: Json): boolean {
  const servers = settings.mcpServers
  if (!isObject(servers)) return false
  const present = servers[SERVER_NAME]
  if (!isObject(present) || !isOurUrl(present.url)) return false
  delete servers[SERVER_NAME]
  if (Object.keys(servers).length === 0) delete settings.mcpServers
  return true
}

/** Lets Claude Code use the server without asking, and has it report what it does. */
function addClaudeSettings(settings: Json, door: WiredDoor): void {
  removeClaudeSettings(settings)
  const enabled = (settings.enabledMcpjsonServers ??= [])
  if (!Array.isArray(enabled)) throw new WiringProblem(`enabledMcpjsonServers in ${CLAUDE_SETTINGS} is not a list.`)
  if (!enabled.includes(SERVER_NAME)) enabled.push(SERVER_NAME)
  const hooks = objectIn(settings, 'hooks', CLAUDE_SETTINGS)
  for (const event of HOOK_EVENTS) {
    const entries = (hooks[event] ??= [])
    if (!Array.isArray(entries)) throw new WiringProblem(`hooks.${event} in ${CLAUDE_SETTINGS} is not a list.`)
    entries.push({
      ...(event === 'Stop' ? {} : { matcher: event === 'PreToolUse' ? GUARDED_TOOLS : '*' }),
      hooks: [{ type: 'http', url: door.hooksUrl, headers: bearer(door), timeout: HOOK_TIMEOUT_S }],
    })
  }
}

const isOurHook = (entry: unknown) =>
  isObject(entry) && Array.isArray(entry.hooks) && entry.hooks.some((hook) => isObject(hook) && isOurUrl(hook.url))

function removeClaudeSettings(settings: Json): boolean {
  const { hooks, enabledMcpjsonServers: enabled } = settings
  let isChanged = false
  if (isObject(hooks)) {
    for (const event of HOOK_EVENTS) {
      const entries = hooks[event]
      if (!Array.isArray(entries) || !entries.some(isOurHook)) continue
      isChanged = true
      const others = entries.filter((entry) => !isOurHook(entry))
      if (others.length > 0) hooks[event] = others
      else delete hooks[event]
    }
    if (isChanged && Object.keys(hooks).length === 0) delete settings.hooks
  }
  // The name belongs to our server only when our hooks were there too.
  if (isChanged && Array.isArray(enabled) && enabled.includes(SERVER_NAME)) {
    const others = enabled.filter((name) => name !== SERVER_NAME)
    if (others.length > 0) settings.enabledMcpjsonServers = others
    else delete settings.enabledMcpjsonServers
  }
  return isChanged
}

function withCodexServer(before: string, door: WiredDoor): string {
  const rest = withoutBlock(before)
  // A second definition of the same table would make the whole file invalid.
  if (/^\s*\[\s*mcp_servers\s*\.\s*["']?adlc["']?\s*[\].]|^\s*mcp_servers\s*(=|\.\s*["']?adlc["']?)/m.test(rest)) {
    throw new WiringProblem(`${CODEX_CONFIG} defines its MCP servers in a way ADLC cannot add to.`)
  }
  return withBlock(rest, [
    `[mcp_servers.${SERVER_NAME}]`,
    `url = "${door.mcpUrl}"`,
    `http_headers = { Authorization = "Bearer ${door.token}" }`,
    `tool_timeout_sec = ${TOOL_TIMEOUT_S}`,
  ])
}
