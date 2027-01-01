// Which tools an agent of the catalog gets. Its list can have the names of ADLC, those of other coding agents, a single
// tool, or a tool of an MCP server. What is not on the list is not offered (ADR 0015).
import { MCP_TOOL_PREFIX } from '@adlc/contracts'
import { slugOf } from '@adlc/code/mcp-tools'
import { TOOLS } from '../mcp/tools.js'
import type { AgentTool } from './tool.js'

const ABILITIES = {
  read_files: [
    ...[
      'read_file',
      'list_directory',
      'file_exists',
      'diff_files',
      'project_overview',
      'list_dependencies',
      'file_stats',
    ],
    ...['git_status', 'git_diff', 'git_log', 'git_show', 'git_blame'],
    ...[TOOLS.diagnoseFailure, TOOLS.failureTimeline, TOOLS.getEvidence, TOOLS.runHistory],
    ...[TOOLS.checkEnvironment, TOOLS.serviceLogs],
  ],
  search_code: [
    ...['search_files', 'glob_files', 'code_outline', 'read_symbol', 'find_definition', 'find_references'],
    ...['list_imports', 'find_importers', TOOLS.getContext, TOOLS.findCode, TOOLS.getDependencies],
  ],
  read_memory: [TOOLS.searchMemory],
  edit_files: [
    ...['write_file', 'edit_file', 'multi_edit', 'apply_patch', 'delete_file', 'move_file', 'copy_file'],
    ...['make_directory', TOOLS.addMemory],
  ],
  run_commands: [
    ...['run_command', 'run_tests', 'run_lint', 'run_build', 'run_typecheck', 'run_format'],
    ...['git_add', 'git_commit', 'git_branch', 'git_stash', TOOLS.runTests, TOOLS.startServices],
  ],
} as const satisfies Record<string, readonly string[]>
type Ability = keyof typeof ABILITIES

/** How other coding agents call the same, in small letters. Agents come from their files too. */
const ALIASES: Record<string, Ability> = {
  ...of('read_files', 'read', 'readfile', 'ls', 'notebookread', 'changes', 'problems'),
  ...of('search_code', 'search', 'grep', 'glob', 'codebase', 'usages'),
  ...of('edit_files', 'edit', 'write', 'multiedit', 'notebookedit', 'editfiles'),
  ...of(
    'run_commands',
    'bash',
    'shell',
    'powershell',
    'execute',
    'terminal',
    'runcommands',
    'runinterminal',
    'runtests',
  ),
}
function of(ability: Ability, ...names: string[]): Record<string, Ability> {
  return Object.fromEntries(names.map((name) => [name, ability]))
}

/** A tool of an MCP server that is connected. */
export interface ServerTool {
  /** As `slugOf` names the server. */
  server: string
  /** As the server calls it. */
  name: string
  tool: AgentTool
}

/** `mcp__server`, `mcp__server__tool`, `server/tool` or `server/*`. Null for anything else. `tool` is null for all of them. */
function serverEntry(entry: string): { server: string; tool: string | null } | null {
  const [, server, tool] =
    (entry.startsWith(MCP_TOOL_PREFIX) ? /^mcp__(.+?)(?:__(.+))?$/ : /^([^/]+)\/([^/]+)$/).exec(entry) ?? []
  return server === undefined
    ? null
    : { server: slugOf(server), tool: tool === undefined || tool === '*' ? null : tool }
}

/** Whether an agent with this list uses a server. */
export const usesServer = (listed: readonly string[], name: string) =>
  listed.some((entry) => serverEntry(entry)?.server === slugOf(name))

export const namesServers = (listed: readonly string[]) => listed.some((entry) => serverEntry(entry) !== null)

export interface ChosenTools {
  tools: AgentTool[]
  /** What the list has and nobody here knows. */
  unknown: string[]
}

/** `*` stands for every tool of ADLC. A server is always named. */
export function chosenTools(
  listed: readonly string[],
  own: readonly AgentTool[],
  servers: readonly ServerTool[] = [],
): ChosenTools {
  const chosen = new Set<AgentTool>()
  const unknown: string[] = []
  for (const entry of new Set(listed.map((one) => one.trim()).filter(Boolean))) {
    const found = entry === '*' ? own : [...named(entry, own), ...ofServer(entry, servers)]
    for (const tool of found) chosen.add(tool)
    if (found.length === 0) unknown.push(entry)
  }
  // In one order, whatever the order of the list is: a provider can then reuse the start of a request.
  const all = [...own, ...servers.map(({ tool }) => tool)]
  return { tools: all.filter((tool) => chosen.has(tool)), unknown }
}

function named(entry: string, own: readonly AgentTool[]): AgentTool[] {
  const key = entry.toLowerCase().replaceAll('-', '_')
  const ability = key in ABILITIES ? (key as Ability) : ALIASES[key.replaceAll('_', '')]
  const names: readonly string[] = own.some(({ name }) => name === entry) || !ability ? [entry] : ABILITIES[ability]
  return own.filter(({ name }) => names.includes(name))
}

function ofServer(entry: string, servers: readonly ServerTool[]): AgentTool[] {
  const wanted = serverEntry(entry)
  return servers
    .filter(({ server, name, tool }) => {
      if (tool.name === entry) return true
      return wanted !== null && server === wanted.server && (wanted.tool === null || wanted.tool === name)
    })
    .map(({ tool }) => tool)
}
