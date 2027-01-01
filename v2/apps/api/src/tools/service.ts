// The page with all tools: who has them, and switching them on and off. Everyone in the organization may look, and only
// organization admins may change something.
import { actorFor, type Me, type SwitchToolInputSchema, type ToolSet, type ToolList } from '@adlc/contracts'
import { and, eq, isNull } from 'drizzle-orm'
import type { z } from 'zod'
import { clientOf, recordAudit } from '../audit/record.js'
import { assertCan } from '../auth/access.js'
import { ASSISTANTS } from '../chat/assistants.js'
import { attachTools } from '../chat/tools/attach.js'
import { ownTools } from '../chat/tools/own.js'
import { PLATFORM_TOOLS } from '../chat/tools/platform.js'
import type { ChatTool } from '../chat/tools/tool.js'
import { webTools } from '../chat/tools/web.js'
import { toolsOf } from '../chat/toolset.js'
import type { Db } from '../db/client.js'
import { disabledTools } from '../db/schema.js'
import { notFound } from '../errors.js'
import { foundToolsOf, mcpServersOf, updateMcpServer, type McpDeps } from '../mcp/servers.js'
import type { Caller } from '../projects/service.js'
import { updateWebAccess } from '../web/access.js'
import { BUILTIN, switchesOf, type Switches } from './switches.js'

/** The platform's own tools, each name once: every specialist has its own tool for drafts, with the same name. */
function builtinTools(): { tool: ChatTool; assistants: string[] }[] {
  const shared = [...ownTools, ...attachTools]
  const all = [...PLATFORM_TOOLS.values(), ...ASSISTANTS.flatMap(toolsOf), ...shared]
  return [...new Map(all.map((tool) => [tool.name, tool])).values()].map((tool) => ({
    tool,
    assistants: ASSISTANTS.filter(
      (assistant) => shared.includes(tool) || toolsOf(assistant).some(({ name }) => name === tool.name),
    ).map(({ label }) => label),
  }))
}

const DRAFTS = { label: 'Update the draft', description: 'Saves the draft of something new. Nothing is created.' }

function builtinGroup(switches: Switches): ToolSet {
  return {
    id: 'builtin',
    kind: 'builtin',
    name: 'Built in',
    enabled: switches.builtin,
    problem: null,
    tools: builtinTools().map(({ tool, assistants }) => {
      const { name, access } = tool
      const { label, description } = access === 'draft' ? DRAFTS : tool
      return { name, label, description, access, enabled: switches.isOn({ name }), isNew: false, assistants }
    }),
  }
}

function webGroup(switches: Switches): ToolSet {
  const { enabled, canSearch } = switches.web
  return {
    id: 'web',
    kind: 'web',
    name: 'Web',
    enabled,
    problem: canSearch ? null : 'Searching the web needs a key. Reading a page does not.',
    tools: webTools.map(({ name, label, description, access }) => ({
      ...{ name, label, description, access, enabled: switches.isOn({ name }), isNew: false },
      assistants: ASSISTANTS.map((assistant) => assistant.label),
    })),
  }
}

export async function listTools(db: Db, me: Me): Promise<ToolList> {
  const orgId = me.organization.id
  const [switches, servers] = await Promise.all([switchesOf(db, orgId), mcpServersOf(db, orgId)])
  return {
    groups: [
      builtinGroup(switches),
      webGroup(switches),
      ...servers.map((row): ToolSet => {
        const { id, name, enabled, transport, testedAt, testProblem } = row
        const untested =
          transport === 'http' && !testedAt ? 'Nobody has tested it yet, so its tools are not known.' : null
        const isLocal =
          transport === 'stdio' ? 'It runs on the computer of each person, where VS Code lists its tools.' : null
        return {
          ...{ id, kind: 'mcp', name, enabled, problem: testProblem ?? untested ?? isLocal },
          tools: foundToolsOf(row).map(({ name, tool, label, description, readOnly, isNew }) => ({
            ...{ name, label, description, isNew, assistants: [] },
            access: readOnly ? 'read' : 'write',
            enabled: switches.isOn({ name, server: { id, tool } }),
          })),
        }
      }),
    ],
  }
}

/** Switches a tool or a group. Doing it twice changes nothing. */
export async function switchTool(
  deps: McpDeps,
  caller: Caller,
  { group, tool, enabled }: z.output<typeof SwitchToolInputSchema>,
): Promise<ToolList> {
  const { db } = deps
  const { me, ...origin } = caller
  assertCan(actorFor(me.user), 'org.manage')
  const orgId = me.organization.id
  if (group === 'web' && tool === null) {
    await updateWebAccess(deps, caller, { enabled })
    return listTools(db, me)
  }
  const isOurs = group === 'builtin' || group === 'web'
  const server = isOurs ? null : (await mcpServersOf(db, orgId)).find(({ id }) => id === group)
  if (server === undefined) throw notFound('There is no such group of tools.')
  if (server && tool === null) {
    await updateMcpServer(deps, caller, server.id, { enabled })
    return listTools(db, me)
  }
  const key = server ? foundToolsOf(server).find(({ name }) => name === tool)?.tool : ownKey(group, tool)
  if (!key) throw notFound('There is no such tool.')
  const serverId = server?.id ?? null
  await db.transaction(async (tx) => {
    const isRow = and(
      eq(disabledTools.orgId, orgId),
      serverId ? eq(disabledTools.serverId, serverId) : isNull(disabledTools.serverId),
      eq(disabledTools.tool, key),
    )
    const changed = enabled
      ? await tx.delete(disabledTools).where(isRow).returning()
      : await tx
          .insert(disabledTools)
          .values({ orgId, serverId, tool: key, disabledById: me.user.id })
          .onConflictDoNothing()
          .returning()
    if (changed.length === 0) return
    await recordAudit(tx, {
      orgId,
      actorId: me.user.id,
      client: clientOf(origin),
      action: enabled ? 'tool.switched_on' : 'tool.switched_off',
      targetType: 'tool',
      targetId: tool ?? group,
      after: { group: server?.name ?? (group === 'web' ? 'Web' : 'Built in'), authMethod: origin.authMethod },
    })
  })
  return listTools(db, me)
}

function ownKey(group: string, tool: string | null): string | undefined {
  if (tool === null) return BUILTIN
  const tools = group === 'web' ? webTools : builtinTools().map((one) => one.tool)
  return tools.find(({ name }) => name === tool)?.name
}
