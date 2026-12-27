// What Claude Code's hooks tell about the work on a step: how many tools it used, which files it changed and which
// skills it read. Only these are kept. What a tool was given is looked at and forgotten.
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { SlugSchema } from '@adlc/contracts'
import { z } from 'zod'
import { SERVER_NAME } from './tools.js'

export const HOOK_EVENTS = ['PostToolUse', 'PostToolUseFailure', 'Stop'] as const
/** Where the files of the runs are, in the folder. */
export const RUNS_FOLDER = '.adlc'

const HookInputSchema = z.object({
  session_id: z.string().min(1),
  hook_event_name: z.enum(HOOK_EVENTS),
  tool_name: z.string().optional(),
  tool_input: z.record(z.string(), z.unknown()).optional().catch(undefined),
})

const OWN_TOOL = `mcp__${SERVER_NAME}__`
const EDITING_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])
const FILES_MAX = 2_000
const SKILL_FILE = /^\.adlc\/runs\/[^/]+\/skills\/([^/]+)\/SKILL\.md$/

export interface Activity {
  toolCalls: number
  changedFiles: string[]
  skills: string[]
}

const textIn = (input: Record<string, unknown> | undefined, ...names: string[]) =>
  names.map((name) => input?.[name]).find((value) => typeof value === 'string')

/** A path in the folder, with forward slashes. Null for one outside it. */
export function pathInFolder(folder: string, path: string): string | null {
  const inside = relative(folder, resolve(folder, path))
  if (!inside || isAbsolute(inside) || inside === '..' || inside.startsWith(`..${sep}`)) return null
  return inside.split(sep).join('/')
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
  ) {}

  report(raw: unknown): void {
    const { data } = HookInputSchema.safeParse(raw)
    if (!data) return
    const { session_id: session, hook_event_name: event, tool_name: tool = '', tool_input: input } = data
    if (tool.startsWith(OWN_TOOL)) {
      this.session = session
      return
    }
    if (session !== this.session) return
    if (event === 'Stop') return this.onStop()
    this.toolCalls++
    if (event === 'PostToolUseFailure') return
    const file = textIn(input, 'file_path', 'notebook_path')
    const path = file === undefined ? null : pathInFolder(this.folder, file)
    if (EDITING_TOOLS.has(tool)) {
      if (path && !path.startsWith(`${RUNS_FOLDER}/`) && this.changedFiles.size < FILES_MAX) this.changedFiles.add(path)
      return
    }
    const skill = tool === 'Skill' ? textIn(input, 'skill') : tool === 'Read' && path && SKILL_FILE.exec(path)?.[1]
    if (skill && SlugSchema.safeParse(skill).success) this.skills.add(skill)
  }

  /** What was done since the last step was handed in. */
  get current(): Activity {
    return { toolCalls: this.toolCalls, changedFiles: [...this.changedFiles], skills: [...this.skills] }
  }

  reset(): void {
    this.toolCalls = 0
    this.changedFiles.clear()
    this.skills.clear()
  }
}
