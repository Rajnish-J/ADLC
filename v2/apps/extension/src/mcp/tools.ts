// The tools a harness gets over MCP. Each belongs to one harness of one run, so none of them takes a run or a harness.
import { MEMORY_KINDS, type MemoryKind } from '@adlc/contracts'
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

const text = z.string().trim().min(1)
const assignmentId = z.uuid().describe('The assignment id that came with the step.')
const list = (what: string, max: number) => z.array(text.max(1_000)).max(max).optional().describe(what)

/** @param explain The text for a harness about something that went wrong. */
export function toolServer(actions: ToolActions, version: string, explain: (error: unknown) => string): McpServer {
  const server = new McpServer({ name: SERVER_NAME, title: PLATFORM_NAME, version })
  const answer = async (work: Promise<string>) => {
    try {
      return { content: [{ type: 'text' as const, text: await work }] }
    } catch (error) {
      return { content: [{ type: 'text' as const, text: explain(error) }], isError: true }
    }
  }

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
  return server
}
