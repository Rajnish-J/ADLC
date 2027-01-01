// What a person attaches to a chat: an agent, skills, MCP servers and single tools. What they may see and what still
// exists is looked up again for every message, so anything that is gone is left out and the chat goes on.
import {
  MCP_TOOL_PREFIX,
  PROJECT_ROLES,
  type AgentDetail,
  type ChatAttachment,
  type ChatAttachmentInput,
  type ChatLeftOut,
  type ChatOption,
  type Me,
  type Skill,
} from '@adlc/contracts'
import type { ProjectAccess } from '../auth/access.js'
import { findEntries, listAgents, listSkills, skillsOfAgent } from '../catalog/service.js'
import type { Db } from '../db/client.js'
import { HttpError } from '../errors.js'
import { McpProblem, type McpConnections, type McpServerRow } from '../mcp/connections.js'
import { foundToolsOf, mcpServersOf } from '../mcp/servers.js'
import { SWITCHED_OFF, switchesOf } from '../tools/switches.js'
import type { Choice } from './select/words.js'
import { toolsOfServer } from './tools/mcp.js'
import { PLATFORM_TOOLS, refusal } from './tools/platform.js'
import type { ChatTool } from './tools/tool.js'

/** Of all attached texts together. More would leave no room for the conversation. */
const MAX_TEXT_CHARS = 120_000

const NO_PROJECT = 'Pick the project that it belongs to first.'
const NOT_HERE = 'It is not in the project of this chat, or it was deleted.'
const WRONG_ROLE = 'Your role in this project does not allow it.'
const IN_VS_CODE = 'It is a command that runs on your computer, so a chat on the platform cannot use it.'

export interface Found {
  agent: AgentDetail | null
  /** The attached ones, then those of the agent. */
  skills: Skill[]
  /** The servers with attached tools. `only` names them, and null means all. */
  servers: { row: McpServerRow; only: Set<string> | null }[]
  /** Tools of the platform that the assistant does not have itself, or has as well. */
  tools: ChatTool[]
  leftOut: (ChatLeftOut & { name: string })[]
}
const NOTHING: Found = { agent: null, skills: [], servers: [], tools: [], leftOut: [] }

/** Whether the person's role is high enough for an agent or skill. Organization admins may use all. */
function mayUse({ minProjectRole }: Pick<Skill, 'minProjectRole'>, { actor }: ProjectAccess): boolean {
  if (minProjectRole === null || actor.orgRole === 'org_admin') return true
  return actor.projectRole !== null && PROJECT_ROLES.indexOf(actor.projectRole) <= PROJECT_ROLES.indexOf(minProjectRole)
}

function serverProblem(row: McpServerRow | undefined): string | null {
  if (!row) return 'It was removed.'
  if (!row.enabled) return 'An organization admin switched it off.'
  if (row.transport !== 'http') return IN_VS_CODE
  return row.testedAt ? null : 'An organization admin has to test it first.'
}

/** `mcp__<slug>__<tool>`. A slug never holds two underscores in a row. */
const slugIn = (tool: string) => tool.slice(MCP_TOOL_PREFIX.length).split('__', 1)[0]

/** Looks up what is attached, without asking any MCP server. */
export async function findAttached(
  db: Db,
  me: Me,
  access: ProjectAccess | null,
  attachments: readonly ChatAttachmentInput[],
): Promise<Omit<Found, 'leftOut'> & { leftOut: ChatLeftOut[] }> {
  if (attachments.length === 0) return NOTHING
  const idsOf = (kind: ChatAttachmentInput['kind']) => attachments.flatMap((one) => (one.kind === kind ? [one.id] : []))
  const needsServers = attachments.some(({ kind, id }) => kind === 'mcp' || id.startsWith(MCP_TOOL_PREFIX))
  const [entries, rows, switches] = await Promise.all([
    access
      ? findEntries(db, access, { agents: idsOf('agent'), skills: idsOf('skill') })
      : { agents: [] as AgentDetail[], skills: [] as Skill[] },
    needsServers ? mcpServersOf(db, me.organization.id) : [],
    switchesOf(db, me.organization.id),
  ])

  const found = { agent: null as AgentDetail | null, skills: [] as Skill[], tools: [] as ChatTool[] }
  const servers = new Map<string, Found['servers'][number]>()
  const leftOut: ChatLeftOut[] = []

  function add({ kind, id }: ChatAttachmentInput): string | null {
    if (kind === 'agent' || kind === 'skill') {
      if (!access) return NO_PROJECT
      const entry = (kind === 'agent' ? entries.agents : entries.skills).find((one) => one.id === id)
      if (!entry) return NOT_HERE
      if (!mayUse(entry, access)) return WRONG_ROLE
      if ('enabled' in entry) {
        if (!(entry as AgentDetail).enabled) return 'It is switched off in this project.'
        found.agent = entry as AgentDetail
      } else found.skills.push(entry)
      return null
    }
    if (kind === 'mcp') {
      const row = rows.find((one) => one.id === id)
      const problem = serverProblem(row)
      if (!problem) servers.set(row!.id, { row: row!, only: null })
      return problem
    }
    if (id.startsWith(MCP_TOOL_PREFIX)) {
      const row = rows.find(({ slug }) => slug === slugIn(id))
      const problem = serverProblem(row)
      if (problem) return `${row?.name ?? 'Its MCP server'}: ${problem}`
      const known = foundToolsOf(row!).find(({ name }) => name === id)
      if (!known) return `${row!.name} no longer has this tool.`
      if (!switches.allows({ name: id, server: { id: row!.id, tool: known.tool } })) return SWITCHED_OFF
      const server = servers.get(row!.id) ?? { row: row!, only: new Set<string>() }
      server.only?.add(id)
      servers.set(row!.id, server)
      return null
    }
    const tool = PLATFORM_TOOLS.get(id)
    if (!tool) return 'There is no such tool.'
    const reason = refusal(tool, me, access, switches)
    if (!reason) found.tools.push(tool)
    return reason
  }
  for (const { kind, id } of attachments) {
    const problem = add({ kind, id })
    if (problem) leftOut.push({ kind, id, problem })
  }

  if (found.agent) {
    const known = new Set(found.skills.map(({ slug }) => slug))
    const own = await skillsOfAgent(db, access!, found.agent.slug)
    found.skills.push(...own.filter((skill) => !known.has(skill.slug) && mayUse(skill, access!)))
  }
  return { ...found, servers: [...servers.values()], leftOut }
}

/** What an answer works with, and what the person has to know about it. */
export interface Setup extends Omit<Found, 'leftOut' | 'servers'> {
  /** The names of the MCP servers that `tools` has tools of. */
  servers: string[]
  notes: string[]
}

/** Everything that is attached, with the tools of the MCP servers. What does not work becomes a note. */
export async function loadSetup(
  { db, connections }: { db: Db; connections: McpConnections },
  me: Me,
  access: ProjectAccess | null,
  attachments: readonly ChatAttachment[],
  signal: AbortSignal,
): Promise<Setup> {
  const found = await findAttached(db, me, access, attachments)
  const nameOf = ({ kind, id }: ChatAttachmentInput) =>
    attachments.find((one) => one.kind === kind && one.id === id)?.name ?? id
  const without = (name: string, problem: string) => `This answer is without ${name}. ${problem}`
  const notes = found.leftOut.map((one) => without(nameOf(one), one.problem))

  const remote = await Promise.all(
    found.servers.map(async ({ row, only }) => {
      try {
        const tools = await toolsOfServer(connections, row, signal)
        for (const name of only ?? []) {
          if (tools.some((tool) => tool.name === name)) continue
          notes.push(without(nameOf({ kind: 'tool', id: name }), `${row.name} no longer has this tool.`))
        }
        return { name: row.name, tools: only ? tools.filter(({ name }) => only.has(name)) : tools }
      } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof McpProblem)) throw error
        notes.push(without(row.name, error.message))
        return { name: row.name, tools: [] }
      }
    }),
  )

  let room = MAX_TEXT_CHARS - (found.agent?.instructions.length ?? 0)
  const skills = found.skills.filter(({ name, instructions }) => {
    if (instructions.length <= room) {
      room -= instructions.length
      return true
    }
    notes.push(without(name, 'The attached texts are too long together.'))
    return false
  })
  return {
    agent: found.agent,
    skills,
    tools: [...found.tools, ...remote.flatMap(({ tools }) => tools)],
    servers: remote.filter(({ tools }) => tools.length > 0).map(({ name }) => name),
    notes,
  }
}

/** The tools of MCP servers that the person could attach, without those that the chat has. No server is asked. */
export async function otherTools(db: Db, me: Me, attachments: readonly ChatAttachmentInput[]): Promise<Choice[]> {
  const [rows, switches] = await Promise.all([mcpServersOf(db, me.organization.id), switchesOf(db, me.organization.id)])
  const has = (kind: ChatAttachmentInput['kind'], id: string) =>
    attachments.some((one) => one.kind === kind && one.id === id)
  return rows
    .filter((row) => serverProblem(row) === null && !has('mcp', row.id))
    .flatMap((row) =>
      foundToolsOf(row).flatMap(({ name, tool, label, description }): Choice[] => {
        const server = { id: row.id, name: row.name, tool }
        return has('tool', name) || !switches.allows({ name, server }) ? [] : [{ name, label, description, server }]
      }),
    )
}

/** Everything that the person can attach to a chat about this project. */
export async function listOptions(db: Db, me: Me, access: ProjectAccess | null): Promise<ChatOption[]> {
  const [{ agents }, { skills }, rows, switches] = await Promise.all([
    access ? listAgents(db, me, access.project.key) : { agents: [] },
    access ? listSkills(db, me, access.project.key) : { skills: [] },
    mcpServersOf(db, me.organization.id),
    switchesOf(db, me.organization.id),
  ])
  const servers = rows.filter((row) => serverProblem(row) === null)
  const hint = ({ slug, branch }: Pick<Skill, 'slug' | 'branch'>) => (branch ? `${slug}, branch ${branch}` : slug)
  return [
    ...agents
      .filter((agent) => agent.enabled && mayUse(agent, access!))
      .map((agent): ChatOption => ({ kind: 'agent', ...pick(agent), hint: hint(agent) })),
    ...skills
      .filter((skill) => mayUse(skill, access!))
      .map((skill): ChatOption => ({ kind: 'skill', ...pick(skill), hint: hint(skill) })),
    ...servers.map(({ id, name, foundTools: { length } }): ChatOption => {
      const description = length === 0 ? '' : `${length} ${length === 1 ? 'tool' : 'tools'}`
      return { kind: 'mcp', id, name, hint: 'MCP server', description }
    }),
    ...servers.flatMap((row) =>
      foundToolsOf(row).flatMap((tool): ChatOption[] => {
        if (!switches.allows({ name: tool.name, server: { id: row.id, tool: tool.tool } })) return []
        const name = `${tool.label} (${row.name})`
        return [{ kind: 'tool', id: tool.name, name, hint: row.name, description: short(tool.description) }]
      }),
    ),
    ...[...PLATFORM_TOOLS.values()]
      .filter((tool) => refusal(tool, me, access, switches) === null)
      .map(({ name, label, description }): ChatOption => {
        return { kind: 'tool', id: name, name: label, hint: 'ADLC', description: short(description) }
      }),
  ]
}

const short = (text: string) => (text.length > 200 ? `${text.slice(0, 197)}...` : text)
const pick = ({ id, name, description }: Pick<Skill, 'id' | 'name' | 'description'>) => {
  return { id, name, description: short(description) }
}

/** Checks what the person wants to attach, and names it. What was attached before may stay, also when it is gone. */
export async function nameAttachments(
  db: Db,
  me: Me,
  access: ProjectAccess | null,
  wanted: readonly ChatAttachmentInput[],
  before: readonly ChatAttachment[] = [],
): Promise<ChatAttachment[]> {
  const isSame = (a: ChatAttachmentInput) => (b: ChatAttachmentInput) => a.kind === b.kind && a.id === b.id
  const added = wanted.filter((one) => !before.some(isSame(one)))
  if (added.length === 0) return wanted.map((one) => before.find(isSame(one))!)
  const [options, { leftOut }] = await Promise.all([listOptions(db, me, access), findAttached(db, me, access, added)])
  return wanted.map((one) => {
    const kept = before.find(isSame(one))
    if (kept) return kept
    const option = options.find(isSame(one))
    if (option) return { kind: option.kind, id: option.id, name: option.name }
    const problem = leftOut.find(isSame(one))?.problem ?? 'It is not available.'
    throw new HttpError(422, 'cannot_attach', `This cannot be attached. ${problem}`)
  })
}
