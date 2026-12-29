// The tools a harness gets over MCP. Each belongs to one harness of one run, so none of them takes a run or a harness.
// They come in groups, because every tool costs a harness context: a step gets the groups it needs.
import { DEFAULT_TOOL_GROUPS, MEMORY_KINDS, TOOL_GROUPS, type MemoryKind, type ToolGroup } from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'
import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'

export const SERVER_NAME = 'adlc'
export const TOOLS = {
  nextStep: 'adlc_next_step',
  submitPlan: 'adlc_submit_plan',
  completeStep: 'adlc_complete_step',
  searchMemory: 'adlc_search_memory',
  addMemory: 'adlc_add_memory',
} as const

/** What the platform takes for a plan or an output. */
export const TEXT_MAX = 200_000
/**
 * How long an answer with things to know may be. Claude Code warns above 10,000 tokens, and puts more than 50,000
 * characters into a file. A step itself is never cut: the harness needs all of it.
 */
export const ANSWER_MAX = 30_000

export interface CompletedStep {
  assignmentId: string
  summary?: string | undefined
  error?: string | undefined
  skillsUsed?: string[] | undefined
  changedFiles?: string[] | undefined
}
export interface MemoryNote {
  title: string
  content: string
  kind: MemoryKind
}

/** What the tools do. Each answers with a text for the harness. */
export interface ToolActions {
  /** Waits a while for a step when there is none. */
  nextStep(signal: AbortSignal): Promise<string>
  submitPlan(assignmentId: string, plan: string): Promise<string>
  completeStep(step: CompletedStep): Promise<string>
  searchMemory(query: string, limit: number): Promise<string>
  addMemory(note: MemoryNote): Promise<string>
}

/** The groups of a step. Those this version does not know are left out, and `run` is always there. */
export function toolGroupsOf(names: readonly string[] | undefined): readonly ToolGroup[] {
  if (names === undefined) return DEFAULT_TOOL_GROUPS
  return TOOL_GROUPS.filter((group) => group === 'run' || names.includes(group))
}

/** Cuts an answer that is too long, and says how to get the rest. */
export function limited(answer: string, howToGetMore: string, max = ANSWER_MAX): string {
  if (answer.length <= max) return answer
  const note = `\n\n[Cut here: the answer has ${answer.length} characters. ${howToGetMore}]`
  // Not in the middle of a character that takes two.
  const cut = answer.slice(0, max - note.length).replace(/[\uD800-\uDBFF]$/, '')
  return cut + note
}

const text = z.string().trim().min(1)
const assignmentId = z.uuid().describe('The assignment id that came with the step.')
const list = (what: string, max: number) => z.array(text.max(1_000)).max(max).optional().describe(what)

type Answer = (work: Promise<string>) => Promise<{ content: { type: 'text'; text: string }[]; isError?: true }>
type AddGroup = (server: McpServer, actions: ToolActions, answer: Answer) => void

const addRunTools: AddGroup = (server, actions, answer) => {
  server.registerTool(
    TOOLS.nextStep,
    {
      title: 'Next step',
      description:
        `Gets your next step of the ${PLATFORM_NAME} run, with everything you need for it. ` +
        'Call it first, and again after every step you hand in. It can wait up to a minute.',
      inputSchema: z.object({}),
    },
    (_input, { mcpReq }) => answer(actions.nextStep(mcpReq.signal)),
  )
  server.registerTool(
    TOOLS.submitPlan,
    {
      title: 'Submit plan',
      description:
        'Hands in the plan of a step that asks for one. A person may have to approve it before it is executed.',
      inputSchema: z.object({ assignmentId, plan: text.max(TEXT_MAX).describe('The whole plan, in Markdown.') }),
    },
    (input) => answer(actions.submitPlan(input.assignmentId, input.plan)),
  )
  server.registerTool(
    TOOLS.completeStep,
    {
      title: 'Complete step',
      description:
        'Hands in the result of a step you executed. Use `error` instead of `summary` only when the step cannot be done: ' +
        'that ends the step as failed.',
      inputSchema: z.object({
        assignmentId,
        summary: text
          .max(TEXT_MAX)
          .optional()
          .describe('What you did and what the next step needs to know, in Markdown.'),
        error: text.max(2_000).optional().describe('Why the step cannot be done.'),
        skillsUsed: list('The slugs of the skills you followed.', 100),
        changedFiles: list('The files you changed, relative to the project folder.', 2_000),
      }),
    },
    (input) => answer(actions.completeStep(input)),
  )
}

const addMemoryTools: AddGroup = (server, actions, answer) => {
  server.registerTool(
    TOOLS.searchMemory,
    {
      title: 'Search memory',
      description: 'Finds what the team wrote down about this project: decisions, conventions and learnings.',
      inputSchema: z.object({ query: text.max(1_000), limit: z.int().min(1).max(20).default(8) }),
      annotations: { readOnlyHint: true },
    },
    ({ query, limit }) => answer(actions.searchMemory(query, limit)),
  )
  server.registerTool(
    TOOLS.addMemory,
    {
      title: 'Add memory',
      description: 'Writes down something that later work on this project should know. Never put secrets in it.',
      inputSchema: z.object({
        title: text.max(200),
        content: text.max(20_000),
        kind: z.enum(MEMORY_KINDS).default('learning'),
      }),
    },
    (note) => answer(actions.addMemory(note)),
  )
}

const GROUPS: Record<ToolGroup, AddGroup> = { run: addRunTools, memory: addMemoryTools }

/** @param explain The text for a harness about something that went wrong. */
export function toolServer(
  actions: ToolActions,
  version: string,
  explain: (error: unknown) => string,
  groups: readonly ToolGroup[] = DEFAULT_TOOL_GROUPS,
): McpServer {
  const server = new McpServer({ name: SERVER_NAME, title: PLATFORM_NAME, version })
  const answer: Answer = async (work) => {
    try {
      return { content: [{ type: 'text', text: await work }] }
    } catch (error) {
      return { content: [{ type: 'text', text: explain(error) }], isError: true }
    }
  }
  for (const group of groups) GROUPS[group](server, actions, answer)
  return server
}
