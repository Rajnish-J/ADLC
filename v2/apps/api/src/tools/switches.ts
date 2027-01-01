// Which tools organization admins switched off. It is read again for every request to a model and before every call, so
// a switch also counts in a chat that is open.
import { eq } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { disabledTools } from '../db/schema.js'

/** Stands for the whole group of the platform's own tools. The switch of an MCP server is in its own row. */
export const BUILTIN = 'builtin/*'
export const SWITCHED_OFF = 'An organization admin switched it off.'

/** A tool by the name that its server gave it, or one of the platform without a server. */
export interface ToolRef {
  name: string
  server?: { id: string; tool: string } | undefined
}

export class Switches {
  private readonly off: ReadonlySet<string>

  constructor(rows: readonly { serverId: string | null; tool: string }[]) {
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

  /** Whether the tool can be used. For a tool of an MCP server, the server has to be on as well. */
  allows(tool: ToolRef): boolean {
    return this.isOn(tool) && (tool.server !== undefined || this.builtin)
  }
}

export const ALL_ON = new Switches([])

export const switchesOf = async (db: Db, orgId: string): Promise<Switches> =>
  new Switches(
    await db
      .select({ serverId: disabledTools.serverId, tool: disabledTools.tool })
      .from(disabledTools)
      .where(eq(disabledTools.orgId, orgId)),
  )
