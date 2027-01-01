// What Claude Code's hooks tell about the work on a step: how many tools it used, which files it changed and which
// skills it read, and for the recording of the run each tool with its result (ADR 0011). A command and its output go
// along, and the recorder leaves them out when the project does not record them. Anything else that a tool was given or
// answered is looked at and forgotten. Before Claude Code changes a file or runs a command, it asks here first, and a rule
// of the project can say no (ADR 0013).
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { SlugSchema } from '@adlc/contracts'
import { z } from 'zod'
import type { Seen } from '../runs/recorder.js'
import type { SeenActions, Wanted } from '../security/guard.js'
import { SERVER_NAME } from './tools.js'

export const HOOK_EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Stop'] as const
/** Where the files of the runs are, in the folder. */
export const RUNS_FOLDER = '.adlc'

const HookInputSchema = z.object({
  session_id: z.string().min(1),
  hook_event_name: z.enum(HOOK_EVENTS),
  tool_name: z.string().optional(),
  tool_input: z.record(z.string(), z.unknown()).optional().catch(undefined),
  tool_response: z.unknown().optional(),
  /** Why a tool failed. */
  error: z.string().optional().catch(undefined),
  is_interrupt: z.boolean().optional().catch(undefined),
  duration_ms: z.number().nonnegative().optional().catch(undefined),
  /** Set in a subagent. */
  agent_type: z.string().optional().catch(undefined),
})
type HookInput = z.infer<typeof HookInputSchema>

const OWN_TOOL = `mcp__${SERVER_NAME}__`
const EDITING_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])
const COMMAND_TOOLS = new Set(['Bash', 'PowerShell'])
/** The tools that a rule can say no to. Claude Code asks before each of them. */
export const GUARDED_TOOLS = [...EDITING_TOOLS, ...COMMAND_TOOLS].join('|')
const FILES_MAX = 2_000
const NAME_MAX = 200
const PATH_MAX = 1_000
const COMMAND_MAX = 10_000
/** How Claude Code begins the text about a command that failed. */
const EXIT_CODE = /^Exit code (\d{1,10})\b/
const SKILL_FILE = /^\.adlc\/runs\/[^/]+\/skills\/([^/]+)\/SKILL\.md$/

export interface Activity {
  toolCalls: number
  changedFiles: string[]
  skills: string[]
  /** What the models took for what is handed in next. Only for a coding agent that tells it. */
  usage?: Usage
}

export interface Usage {
  model: string
  /** Left out when a provider did not count every request: a part of a number is a wrong number. */
  tokensIn?: number
  tokensOut?: number
}

const textIn = (input: Record<string, unknown> | undefined, ...names: string[]) =>
  names.map((name) => input?.[name]).find((value) => typeof value === 'string')

/** A path in the folder, with forward slashes. Null for one outside it. */
export function pathInFolder(folder: string, path: string): string | null {
  const inside = relative(folder, resolve(folder, path))
  if (!inside || isAbsolute(inside) || inside === '..' || inside.startsWith(`..${sep}`)) return null
  return inside.split(sep).join('/')
}

const commandResponse = z.object({
  stdout: z.string().catch(''),
  stderr: z.string().catch(''),
  interrupted: z.boolean().catch(false),
})

/** What the recording of a run keeps of one tool that was used. */
function seenOf(input: HookInput, path: string | null): Seen {
  const { tool_name: name = '', hook_event_name: event, tool_input: given, error, duration_ms: took } = input
  const hasFailed = event === 'PostToolUseFailure'
  const about = {
    tool: name.slice(0, NAME_MAX) || 'unknown',
    ...(took === undefined ? {} : { durationMs: Math.round(took) }),
    ...(input.agent_type ? { agentName: input.agent_type.slice(0, NAME_MAX) } : {}),
  }
  const command = textIn(given, 'command')
  const response = commandResponse.safeParse(input.tool_response).data
  const code = EXIT_CODE.exec(error ?? '')?.[1]
  const wasStopped = input.is_interrupt === true || response?.interrupted === true
  // One in the background has no end yet, and one that could not start has none at all.
  const hasEnded = given?.run_in_background !== true && (hasFailed ? code !== undefined || wasStopped : true)
  if (COMMAND_TOOLS.has(name) && command && hasEnded) {
    const output = hasFailed ? error : [response?.stdout, response?.stderr].filter(Boolean).join('\n')
    return {
      type: 'command.finished',
      ...about,
      exitCode: wasStopped ? null : hasFailed ? Number(code) : 0,
      command: command.slice(0, COMMAND_MAX),
      ...(output?.trim() ? { content: output } : {}),
    }
  }
  return {
    type: hasFailed ? 'tool.failed' : 'tool.called',
    ...about,
    ...(path && path.length <= PATH_MAX ? { path } : {}),
  }
}

/** What the rules say about the work of a coding agent. */
export interface HookGuard {
  /** Why it may not be done. */
  refusal(wanted: Wanted): string | null
  ran(command: string): void
  readonly actions: SeenActions['actions']
  reset(): void
}

/** The answer to a hook. Without one, the hook has no opinion on what Claude Code does. */
export interface HookAnswer {
  hookSpecificOutput: { hookEventName: 'PreToolUse'; permissionDecision: 'deny'; permissionDecisionReason: string }
}

export class HookActivity {
  /** The Claude session that works on the run. Others in the same folder have nothing to do with it. */
  private session: string | null = null
  private toolCalls = 0
  private readonly changedFiles = new Set<string>()
  private readonly skills = new Set<string>()

  constructor(
    private readonly folder: string,
    /** The harness ended its turn. */
    private readonly onStop: () => void,
    /** A tool was used, for the recording of the run. */
    private readonly onSeen: (seen: Seen) => void = () => {},
    private readonly guard: HookGuard | null = null,
    /** The root of the repository, and where the folder is in it, such as `web/`. Rules name their files from there. */
    private readonly place: () => { root: string; prefix: string } | null = () => null,
  ) {}

  report(raw: unknown): HookAnswer | undefined {
    const { data } = HookInputSchema.safeParse(raw)
    if (!data) return
    if (data.hook_event_name === 'PreToolUse') return this.answer(data)
    const { session_id: session, hook_event_name: event, tool_name: tool = '', tool_input: input } = data
    if (tool.startsWith(OWN_TOOL)) {
      this.session = session
      return
    }
    if (session !== this.session) return
    if (event === 'Stop') return void this.onStop()
    this.toolCalls++
    const command = textIn(input, 'command')
    if (COMMAND_TOOLS.has(tool) && command) this.guard?.ran(command)
    const file = textIn(input, 'file_path', 'notebook_path')
    const path = file === undefined ? null : pathInFolder(this.folder, file)
    const place = path ?? (typeof input?.path === 'string' ? pathInFolder(this.folder, input.path) : null)
    this.onSeen(seenOf(data, place))
    if (event === 'PostToolUseFailure') return
    if (EDITING_TOOLS.has(tool)) {
      if (path && !path.startsWith(`${RUNS_FOLDER}/`) && this.changedFiles.size < FILES_MAX) this.changedFiles.add(path)
      return
    }
    const skill = tool === 'Skill' ? textIn(input, 'skill') : tool === 'Read' && path && SKILL_FILE.exec(path)?.[1]
    if (skill && SlugSchema.safeParse(skill).success) this.skills.add(skill)
  }

  /** Whether a tool may do what it is about to do. */
  private answer({ session_id: session, tool_name: tool = '', tool_input: input }: HookInput): HookAnswer | undefined {
    if (session !== this.session) return
    const file = textIn(input, 'file_path', 'notebook_path')
    const command = textIn(input, 'command')
    const path = file === undefined || !EDITING_TOOLS.has(tool) ? null : this.pathInRepository(file)
    const reason = path
      ? this.guard?.refusal({ path })
      : COMMAND_TOOLS.has(tool) && command
        ? this.guard?.refusal({ command })
        : null
    if (!reason) return
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    }
  }

  private pathInRepository(file: string): string | null {
    const place = this.place()
    const path = pathInFolder(this.folder, file)
    // The folder can be behind a link, so its own path comes first.
    if (path) return `${place?.prefix ?? ''}${path}`
    return place && pathInFolder(place.root, resolve(this.folder, file))
  }

  /** What the rules had to do with since the last step was handed in. */
  get seenActions(): SeenActions {
    return { actions: [...(this.guard?.actions ?? [])], commandsSeen: this.session !== null }
  }

  /** What was done since the last step was handed in. */
  get current(): Activity {
    return { toolCalls: this.toolCalls, changedFiles: [...this.changedFiles], skills: [...this.skills] }
  }

  reset(): void {
    this.toolCalls = 0
    this.changedFiles.clear()
    this.skills.clear()
    this.guard?.reset()
  }
}
