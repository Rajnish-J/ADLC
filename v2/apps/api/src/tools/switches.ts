// Which tools organization admins switched off, and whether the web is on. It is read again for every request to a model and before every call, so
// a switch also counts in a chat that is open.
import { eq } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { disabledTools } from '../db/schema.js'
import { webAccessOf } from '../web/access.js'

/** Stands for the whole group of the platform's own tools. The switch of an MCP server is in its own row. */
export const BUILTIN = 'builtin/*'
export const SWITCHED_OFF = 'An organization admin switched it off.'

export const FETCH_URL = 'fetch_url'
export const WEB_SEARCH = 'web_search'
const isForWeb = ({ name, server }: ToolRef) => !server && (name === FETCH_URL || name === WEB_SEARCH)

/** Web access is off until an admin switches it on, unlike everything else. */
export interface WebSwitch {
  enabled: boolean
  /** Whether there is a key for a search. */
  canSearch: boolean
}

/** A tool by the name that its server gave it, or one of the platform without a server. */
export interface ToolRef {
  name: string
  server?: { id: string; tool: string } | undefined
}

export class Switches {
  private readonly off: ReadonlySet<string>

  constructor(
    rows: readonly { serverId: string | null; tool: string }[],
    readonly web: WebSwitch = { enabled: false, canSearch: false },
  ) {
    this.off = new Set(rows.map(({ serverId, tool }) => `${serverId ?? ''} ${tool}`))
  }

  /** Whether the group of the platform's own tools is on. */
  get builtin(): boolean {
    return !this.off.has(` ${BUILTIN}`)
  }

  /** The switch of one tool, whatever the one of its group says. */
  isOn({ name, server }: ToolRef): boolean {
    return !this.off.has(`${server?.id ?? ''} ${server?.tool ?? name}`)
  }

  /** Why nobody can use the tool now, or null. For a tool of an MCP server, the server has to be on as well. */
  problem(tool: ToolRef): string | null {
    if (!this.isOn(tool)) return SWITCHED_OFF
    if (tool.server) return null
    if (!isForWeb(tool)) return this.builtin ? null : SWITCHED_OFF
    if (!this.web.enabled) return 'Web access is off. An organization admin can switch it on.'
    if (tool.name === WEB_SEARCH && !this.web.canSearch) return 'An organization admin has to add a key for it first.'
    return null
  }

  allows(tool: ToolRef): boolean {
    return this.problem(tool) === null
  }
}

export const ALL_ON = new Switches([], { enabled: true, canSearch: true })

export async function switchesOf(db: Db, orgId: string): Promise<Switches> {
  const [rows, web] = await Promise.all([
    db
      .select({ serverId: disabledTools.serverId, tool: disabledTools.tool })
      .from(disabledTools)
      .where(eq(disabledTools.orgId, orgId)),
    webAccessOf(db, orgId),
  ])
  return new Switches(rows, { enabled: web?.enabled ?? false, canSearch: web?.searchProvider != null })
}
