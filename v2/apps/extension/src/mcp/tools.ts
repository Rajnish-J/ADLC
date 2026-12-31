// The tools a harness gets over MCP. Each belongs to one harness of one run, so none of them takes a run or a harness.
// They come in groups, because every tool costs a harness context: a step gets the groups it needs.
import {
  CONTEXT_BUDGET_MIN,
  DEFAULT_TOOL_GROUPS,
  MEMORY_KINDS,
  TOOL_GROUPS,
  type MemoryKind,
  type ToolGroup,
} from '@adlc/contracts'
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
  runTests: 'adlc_run_tests',
  diagnoseFailure: 'adlc_diagnose_failure',
  failureTimeline: 'adlc_get_failure_timeline',
  getEvidence: 'adlc_get_evidence',
  getContext: 'adlc_get_context',
  findCode: 'adlc_find_code',
  getDependencies: 'adlc_get_dependencies',
  runHistory: 'adlc_get_run_history',
  checkEnvironment: 'adlc_check_environment',
  startServices: 'adlc_start_services',
  serviceLogs: 'adlc_get_service_logs',
} as const

/** What the platform takes for a plan or an output. */
export const TEXT_MAX = 200_000
/**
 * How long an answer with things to know may be. Claude Code warns above 10,000 tokens, and puts more than 50,000
 * characters into a file. A step itself is never cut: the harness needs all of it.
 */
export const ANSWER_MAX = 30_000
/** The largest package of code that fits in an answer, with a token of three characters. */
export const ANSWER_TOKENS_MAX = ANSWER_MAX / 3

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

export interface RunTestsRequest {
  name?: string | undefined
  files?: string[] | undefined
}

/** What the tools for tests do. A session left out is the latest one that the harness worked with. */
export interface DebugActions {
  /** Waits a while for the end of the tests. */
  runTests(input: RunTestsRequest, signal: AbortSignal): Promise<string>
  /** Waits a while for the diagnosis. */
  diagnoseFailure(sessionId: string | undefined, signal: AbortSignal): Promise<string>
  failureTimeline(sessionId: string | undefined): Promise<string>
  getEvidence(number: number, sessionId: string | undefined): Promise<string>
  /** The latest diagnosis of the run, for a harness without tools. Null when there is none, or when it is solved. */
  latestDiagnosis(): Promise<string | null>
}

export interface ContextRequest {
  task: string
  /** In tokens. */
  budget: number
}

/** What the tools for the code do. The platform knows the last sync, so each answer says what is another on the disk. */
export interface ContextActions {
  getContext(request: ContextRequest): Promise<string>
  findCode(query: string, limit: number): Promise<string>
  getDependencies(path: string, symbol: string | undefined): Promise<string>
}

/** What the tools for the environment do. Only the person can agree to commands that are new. */
export interface EnvironmentActions {
  /** Whether the project says what it needs. Without that, a step does not get these tools. */
  isDescribed(): Promise<boolean>
  checkEnvironment(): Promise<string>
  /** Waits a while until the services answer. */
  startServices(signal: AbortSignal): Promise<string>
  getServiceLogs(name: string | undefined): Promise<string>
}

/** What the tools do. Each answers with a text for the harness. */
export interface ToolActions
  extends Omit<DebugActions, 'latestDiagnosis'>, ContextActions, Omit<EnvironmentActions, 'isDescribed'> {
  /** Waits a while for a step when there is none. */
  nextStep(signal: AbortSignal): Promise<string>
  submitPlan(assignmentId: string, plan: string): Promise<string>
  completeStep(step: CompletedStep): Promise<string>
  searchMemory(query: string, limit: number): Promise<string>
  addMemory(note: MemoryNote): Promise<string>
  /** What was tried before on the story of the run, and in its earlier steps. */
  runHistory(): Promise<string>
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

const addDebugTools: AddGroup = (server, actions, answer) => {
  const sessionId = z.uuid().optional().describe('The session of a test run that failed. Without it, the latest one.')
  server.registerTool(
    TOOLS.runTests,
    {
      title: 'Run tests',
      description:
        'Runs the tests of the project as its settings say, and tells which failed. The person may have to agree ' +
        'first. It can wait up to a minute: when it says that the tests are not done yet, call it again.',
      inputSchema: z.object({
        name: text.max(100).optional().describe('The name of the test command, when the project has several.'),
        files: list('Only these test files, relative to the project folder.', 100),
      }),
    },
    (input, { mcpReq }) => answer(actions.runTests(input, mcpReq.signal)),
  )
  server.registerTool(
    TOOLS.diagnoseFailure,
    {
      title: 'Diagnose failure',
      description:
        'Tells the likely causes of a failure, each with the evidence for it: requests, logs, the browser and what ' +
        'changed. Call it after tests failed and before you change code. Without a session it looks at your step.',
      inputSchema: z.object({ sessionId }),
    },
    (input, { mcpReq }) => answer(actions.diagnoseFailure(input.sessionId, mcpReq.signal)),
  )
  server.registerTool(
    TOOLS.failureTimeline,
    {
      title: 'Failure timeline',
      description: 'Lists everything that was recorded around a failure in the order of time, with a number for each.',
      inputSchema: z.object({ sessionId }),
      annotations: { readOnlyHint: true },
    },
    (input) => answer(actions.failureTimeline(input.sessionId)),
  )
  server.registerTool(
    TOOLS.getEvidence,
    {
      title: 'Get evidence',
      description: 'Shows one numbered piece of evidence in full, for example the log of the server.',
      inputSchema: z.object({ number: z.int().positive().describe('Its number in the timeline.'), sessionId }),
      annotations: { readOnlyHint: true },
    },
    (input) => answer(actions.getEvidence(input.number, input.sessionId)),
  )
}

const addContextTools: AddGroup = (server, actions, answer) => {
  const annotations = { readOnlyHint: true }
  server.registerTool(
    TOOLS.getContext,
    {
      title: 'Get context',
      description:
        'Finds the code, tests and decisions of this project that matter for a task or a question, each with the ' +
        'reason. Your step may come with such a file already: use this for a part of the task that it does not cover.',
      inputSchema: z.object({
        task: text.max(4_000).describe('The task or question in a sentence or two. Name symbols and files you know.'),
        budget: z
          .int()
          .min(CONTEXT_BUDGET_MIN)
          .max(ANSWER_TOKENS_MAX)
          .default(4_000)
          .describe('How long the answer may be, in tokens.'),
      }),
      annotations,
    },
    (input) => answer(actions.getContext(input)),
  )
  server.registerTool(
    TOOLS.findCode,
    {
      title: 'Find code',
      description: 'Finds functions, classes, types, tables and files by name, by words or by what they are about.',
      inputSchema: z.object({ query: text.max(1_000), limit: z.int().min(1).max(50).default(10) }),
      annotations,
    },
    ({ query, limit }) => answer(actions.findCode(query, limit)),
  )
  server.registerTool(
    TOOLS.getDependencies,
    {
      title: 'Get dependencies',
      description:
        'Tells what uses a file or a symbol, what it uses, which tests cover it and what often changes with it. Call ' +
        'it before you change something that other code may use.',
      inputSchema: z.object({
        path: text.max(1_000).describe('The file, relative to the root of the repository.'),
        symbol: text
          .max(500)
          .optional()
          .describe('A name in it, with its class: PaymentService.charge. Without it, the whole file.'),
      }),
      annotations,
    },
    ({ path, symbol }) => answer(actions.getDependencies(path, symbol)),
  )
}

const addRecordingTools: AddGroup = (server, actions, answer) => {
  server.registerTool(
    TOOLS.runHistory,
    {
      title: 'Get run history',
      description:
        'Tells what was tried before on this story: which steps and tests failed, what was changed and what the agents ' +
        'said about it. Call it before you plan, so that a mistake is not made twice.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    () => answer(actions.runHistory()),
  )
}

const addEnvironmentTools: AddGroup = (server, actions, answer) => {
  server.registerTool(
    TOOLS.checkEnvironment,
    {
      title: 'Check environment',
      description:
        'Tells whether this computer has what the project needs: tools, packages, variables, ports and services, each ' +
        'with what to do about it. Call it when something fails that has little to do with your code.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    () => answer(actions.checkEnvironment()),
  )
  server.registerTool(
    TOOLS.startServices,
    {
      title: 'Start services',
      description:
        'Starts the services of the project, such as its server, and waits until they answer. Use it instead of ' +
        'starting them yourself. The person may have to agree first. It can wait up to a minute: when it says that ' +
        'they are not ready yet, call it again.',
      inputSchema: z.object({}),
    },
    (_input, { mcpReq }) => answer(actions.startServices(mcpReq.signal)),
  )
  server.registerTool(
    TOOLS.serviceLogs,
    {
      title: 'Get service logs',
      description: 'Shows the last lines that a service wrote, when ADLC started it.',
      inputSchema: z.object({
        name: text.max(100).optional().describe('The name of the service, when there are several.'),
      }),
      annotations: { readOnlyHint: true },
    },
    ({ name }) => answer(actions.getServiceLogs(name)),
  )
}

const GROUPS: Record<ToolGroup, AddGroup> = {
  run: addRunTools,
  memory: addMemoryTools,
  debug: addDebugTools,
  context: addContextTools,
  recordings: addRecordingTools,
  environment: addEnvironmentTools,
}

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
