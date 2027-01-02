// Calls the platform API with a personal access token. Knows nothing about VS Code.
import {
  AgentDetailSchema,
  AgentListSchema,
  AgentModelEventSchema,
  AgentServersSchema,
  AgentToolResultSchema,
  AiModelsSchema,
  API_BASE_PATH,
  ApiErrorSchema,
  AUDIT_CLIENT_HEADER,
  BenchmarkDetailSchema,
  BenchmarkListSchema,
  BenchmarkTaskSchema,
  BoardDetailsSchema,
  CatalogSyncResultSchema,
  ChatSessionSchema,
  ChatStreamEventSchema,
  CodeNeighboursSchema,
  CodeSearchResultSchema,
  ContextPackageWithTextsSchema,
  DebugSessionDetailSchema,
  SimilarFailuresSchema,
  type SimilarFailures,
  DebugSessionListSchema,
  EnvironmentCheckSchema,
  EvidenceDetailSchema,
  EvidenceReceiptSchema,
  GitHubAuthorizationSchema,
  McpServerListSchema,
  MemoryItemSchema,
  MemorySearchSchema,
  MeSchema,
  MyRunListSchema,
  NextAssignmentSchema,
  PlatformEventSchema,
  PlatformSchema,
  PolicyExceptionListSchema,
  PolicyOverviewSchema,
  ProjectListSchema,
  ProjectRepositorySchema,
  RunDetailSchema,
  RunHistorySchema,
  RunSchema,
  ScorecardSchema,
  SignedInComputerSchema,
  SignInPlaceSchema,
  StartedBenchmarkTrySchema,
  SkillListSchema,
  SkillSchema,
  StoredVariablesSchema,
  StoryDetailsSchema,
  StoryListSchema,
  TestReportReceiptSchema,
  VariableValuesSchema,
  WorkflowDetailSchema,
  WorkflowListSchema,
  type StoredVariables,
  type VariableValues,
  type AddBenchmarkTaskInput,
  type AgentDetail,
  type AgentList,
  type AgentModelEvent,
  type AgentServers,
  type AgentToolResult,
  type AiModels,
  type AnswerApprovalInput,
  type AskAgentModelInput,
  type BenchmarkDetail,
  type BenchmarkList,
  type BenchmarkTask,
  type BoardDetails,
  type CallAgentToolInput,
  type CatalogSyncResult,
  type ChatSession,
  type ChatStreamEvent,
  type CodeNeighbours,
  type CodeNeighboursQuery,
  type CodeSearchResult,
  type ContextPackageWithTexts,
  type CreateChatSessionInput,
  type CreateMemoryInput,
  type DebugSessionDetail,
  type DebugSessionList,
  type EnvironmentCheck,
  type EvidenceBatch,
  type EvidenceDetail,
  type EvidenceReceipt,
  type FinishBenchmarkTryInput,
  type GitHubAuthorization,
  type SaveGitHubTokenInput,
  type SignInPlace,
  type Me,
  type MakeContextInput,
  type LinkRepositoryInput,
  type McpServerList,
  type MemoryItem,
  type MemorySearch,
  type MyRunList,
  type NextAssignment,
  type NextAssignmentInput,
  type Platform,
  type PlatformEvent,
  type PolicyExceptionList,
  type PolicyOverview,
  type ProjectList,
  type ProjectRepository,
  type Run,
  type RunHistory,
  type RunDetail,
  type Scorecard,
  type Skill,
  type ReportChangesInput,
  type SignInComputerInput,
  type ReportCheckInput,
  type ReportEnvironmentInput,
  type SkillList,
  type StartDebugSessionInput,
  type StartedBenchmarkTry,
  type StartRunInput,
  type StepContextInput,
  type StillRunningInput,
  type StoryDetails,
  type StoryList,
  type SubmitAssignmentInput,
  type SyncCatalogInput,
  type TestReport,
  type TestReportReceipt,
  type ThisComputer,
  type WorkflowDetail,
  type WorkflowList,
} from '@adlc/contracts'
import { readEvents } from './eventStream.js'

const TIMEOUT_MS = 10_000
/** A sync sends every file, and the API may itself wait 30 seconds for the orchestrator. */
const SYNC_TIMEOUT_MS = 60_000
/** The AI provider reads a whole change. */
const JUDGE_TIMEOUT_MS = 120_000
/** A remote MCP server has a minute for a call, and every server for its list. */
const SERVER_TIMEOUT_MS = 90_000
/** An open stream says something at least every 15 seconds. One that is silent for longer is dead. */
const SILENCE_MS = 45_000
/** A run is asked for within minutes of its start, so it is among the newest. */
const RECENT_RUNS = 50

interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false }
}

/**
 * Why a call failed: the API refused the token, nothing useful answered, or the answer was not one this extension
 * understands.
 */
export type PlatformFailure = 'refused' | 'unreachable' | 'unexpected'

/** Its message is for the person, and never holds the token. */
export class PlatformError extends Error {
  constructor(
    readonly failure: PlatformFailure,
    message: string,
    /** The error code of the API, such as `run_ended`. */
    readonly code?: string,
  ) {
    super(message)
    this.name = 'PlatformError'
  }
}

export class PlatformClient {
  constructor(
    private readonly url: string,
    /** Null before anybody is signed in. */
    private readonly token: string | null,
    private readonly timeoutMs = TIMEOUT_MS,
  ) {}

  /** Where and how a person signs in. It can be asked before anybody is signed in. */
  async signInPlace(): Promise<SignInPlace> {
    return this.read('/sign-in', SignInPlaceSchema)
  }

  /** The access token of this computer, for the code that the browser brought. */
  async signInComputer(proof: SignInComputerInput): Promise<string> {
    return (await this.send('POST', '/sign-in/computer', proof, SignedInComputerSchema)).token
  }

  /** Who the token belongs to. */
  async me(): Promise<Me> {
    return this.read('/me', MeSchema)
  }

  async platform(): Promise<Platform> {
    return this.read('/platform', PlatformSchema)
  }

  /** The GitHub account of the person. Null when none is connected. */
  async gitHubAccount(): Promise<GitHubAuthorization | null> {
    return this.read('/me/github-authorization', GitHubAuthorizationSchema.nullable())
  }

  /** Gives the platform a GitHub access token of the person. Only the platform keeps it. */
  async saveGitHubToken(input: SaveGitHubTokenInput): Promise<GitHubAuthorization> {
    return this.send('PUT', '/me/github-authorization/token', input, GitHubAuthorizationSchema)
  }

  /** The active projects the person may see, with their role in each. */
  async projects(): Promise<ProjectList> {
    return this.read('/projects', ProjectListSchema)
  }

  /** Makes it the repository of the project, which has none yet. Its first sync starts. */
  async linkRepository(projectKey: string, input: LinkRepositoryInput): Promise<ProjectRepository> {
    return this.send('POST', `${projectPath(projectKey)}/repository`, input, ProjectRepositorySchema)
  }

  /** The repository that is linked with the project, if there is one. */
  async repository(projectKey: string): Promise<ProjectRepository | null> {
    return this.read(`${projectPath(projectKey)}/repository`, ProjectRepositorySchema.nullable())
  }

  /** Replaces the repository agents and skills of a project with what these files define. */
  async syncCatalog(projectKey: string, input: SyncCatalogInput): Promise<CatalogSyncResult> {
    const path = `${projectPath(projectKey)}/catalog/sync`
    const timeoutMs = Math.max(this.timeoutMs, SYNC_TIMEOUT_MS)
    return this.understand(CatalogSyncResultSchema, await this.call('POST', path, { body: input, timeoutMs }))
  }

  /** The latest runs in every project the person may see, whoever started them. */
  async myRuns(): Promise<MyRunList> {
    return this.read(`/me/runs?limit=${RECENT_RUNS}`, MyRunListSchema)
  }

  async run(projectKey: string, runId: string): Promise<RunDetail> {
    return this.read(runPath(projectKey, runId), RunDetailSchema)
  }

  /** Asks for a run. It waits until a window claims it. */
  async startRun(projectKey: string, input: StartRunInput): Promise<Run> {
    return this.send('POST', `${projectPath(projectKey)}/runs`, input, RunSchema)
  }

  /** @param isRestored The folder has the files that a run needs which tries again from a step. */
  async claimRun(projectKey: string, runId: string, clientId: string, isRestored = false): Promise<Run> {
    const input = { clientId, ...(isRestored ? { restored: true } : {}) }
    return this.send('POST', `${runPath(projectKey, runId)}/claim`, input, RunSchema)
  }

  /** What was tried before, for the coding agent of a run. */
  async runHistory(projectKey: string, runId: string): Promise<RunHistory> {
    return this.read(`${runPath(projectKey, runId)}/history`, RunHistorySchema)
  }

  async nextAssignment(projectKey: string, runId: string, input: NextAssignmentInput): Promise<NextAssignment> {
    return this.send('POST', `${runPath(projectKey, runId)}/next`, input, NextAssignmentSchema)
  }

  async submitAssignment(
    projectKey: string,
    runId: string,
    assignmentId: string,
    input: SubmitAssignmentInput,
  ): Promise<void> {
    const path = `${runPath(projectKey, runId)}/assignments/${encodeURIComponent(assignmentId)}/submit`
    await this.call('POST', path, { body: input })
  }

  /** Sends what a run did, in order. A batch can be sent again. Secrets are taken out first: runs/evidence.ts. */
  async sendEvidence(projectKey: string, runId: string, batch: EvidenceBatch): Promise<EvidenceReceipt> {
    return this.send('POST', `${runPath(projectKey, runId)}/evidence`, batch, EvidenceReceiptSchema)
  }

  /** Sends what the run changed so far, in place of what was sent before. */
  async reportChanges(projectKey: string, runId: string, report: ReportChangesInput): Promise<void> {
    await this.call('POST', `${runPath(projectKey, runId)}/changes`, { body: report })
  }

  /** Sends what the tests said, after their evidence. Sent again, it changes nothing. */
  async addTestRun(projectKey: string, runId: string, report: TestReport): Promise<TestReportReceipt> {
    return this.send('POST', `${runPath(projectKey, runId)}/test-runs`, report, TestReportReceiptSchema)
  }

  /** The debug sessions of a run, the newest first. */
  async debugSessions(projectKey: string, query: { runId: string; limit: number }): Promise<DebugSessionList> {
    const search = new URLSearchParams({ runId: query.runId, limit: String(query.limit) })
    return this.read(`${projectPath(projectKey)}/debug/sessions?${search}`, DebugSessionListSchema)
  }

  async debugSession(projectKey: string, sessionId: string): Promise<DebugSessionDetail> {
    return this.read(sessionPath(projectKey, sessionId), DebugSessionDetailSchema)
  }

  /** Has the platform look for the cause of a failure. */
  async startDebugSession(projectKey: string, input: StartDebugSessionInput): Promise<DebugSessionDetail> {
    return this.send('POST', `${projectPath(projectKey)}/debug/sessions`, input, DebugSessionDetailSchema)
  }

  /** One piece of evidence of the latest diagnosis, in full. */
  async debugEvidence(projectKey: string, sessionId: string, number: number): Promise<EvidenceDetail> {
    return this.read(`${sessionPath(projectKey, sessionId)}/evidence/${number}`, EvidenceDetailSchema)
  }

  /** What was learned from failures with a like meaning. */
  async similarFailures(projectKey: string, sessionId: string): Promise<SimilarFailures> {
    return this.read(`${sessionPath(projectKey, sessionId)}/similar`, SimilarFailuresSchema)
  }

  /** Says that a window is open, which harnesses it has, and what it can do (WINDOW_FEATURES). */
  async windowOpen(clientId: string, harnesses: string[], features: string[], computer?: ThisComputer): Promise<void> {
    const body = { harnesses, features, ...(computer ? { computer } : {}) }
    await this.call('PUT', `/harness-windows/${encodeURIComponent(clientId)}`, { body })
  }

  async windowClosed(clientId: string): Promise<void> {
    await this.call('DELETE', `/harness-windows/${encodeURIComponent(clientId)}`)
  }

  /** Tells what a check of the environment found. A run that waited for it goes on when it passed. */
  async reportCheck(projectKey: string, input: ReportCheckInput): Promise<EnvironmentCheck> {
    return this.send('POST', `${projectPath(projectKey)}/environment/checks`, input, EnvironmentCheckSchema)
  }

  /** Which variables of a project have a stored value. Of a secret one only the name comes back. */
  async storedVariables(projectKey: string): Promise<StoredVariables> {
    return this.read(`${projectPath(projectKey)}/environment/variables`, StoredVariablesSchema)
  }

  /** The stored values of these variables. The platform records who got them. */
  async variableValues(projectKey: string, names: string[]): Promise<VariableValues> {
    const path = `${projectPath(projectKey)}/environment/variables/values`
    return this.send('POST', path, { names }, VariableValuesSchema)
  }

  /** Tells how the services of an environment are now. */
  async reportEnvironment(projectKey: string, id: string, input: ReportEnvironmentInput): Promise<void> {
    await this.call('PUT', `${projectPath(projectKey)}/environment/running/${encodeURIComponent(id)}`, { body: input })
  }

  /** Tells which environments still run on this computer. The others from here are gone. */
  async reportStillRunning(input: StillRunningInput): Promise<void> {
    await this.call('PUT', '/me/computers/running', { body: input })
  }

  /** The MCP servers that the organization connected, not the tools that ADLC itself offers to coding agents. */
  async mcpServers(): Promise<McpServerList> {
    return this.read('/mcp/servers', McpServerListSchema)
  }

  /** The stories assigned to the person. */
  async myStories(): Promise<StoryList> {
    return this.read('/me/stories', StoryListSchema)
  }

  async board(projectKey: string): Promise<BoardDetails> {
    return this.read(`${projectPath(projectKey)}/board`, BoardDetailsSchema)
  }

  async story(projectKey: string, number: number): Promise<StoryDetails> {
    return this.read(`${projectPath(projectKey)}/stories/${number}`, StoryDetailsSchema)
  }

  async workflows(projectKey: string): Promise<WorkflowList> {
    return this.read(`${projectPath(projectKey)}/workflows`, WorkflowListSchema)
  }

  async workflow(projectKey: string, id: string): Promise<WorkflowDetail> {
    return this.read(`${projectPath(projectKey)}/workflows/${id}`, WorkflowDetailSchema)
  }

  /** How good each coding agent was on the runs of the project. Only for those who lead it. */
  async scorecard(projectKey: string): Promise<Scorecard> {
    return this.read(`${projectPath(projectKey)}/quality/scorecard?by=harness`, ScorecardSchema)
  }

  /** The benchmarks of a project, the newest first. This and what follows is only for those who lead it. */
  async benchmarks(projectKey: string): Promise<BenchmarkList> {
    return this.read(`${projectPath(projectKey)}/quality/benchmarks`, BenchmarkListSchema)
  }

  async benchmark(projectKey: string, id: string): Promise<BenchmarkDetail> {
    return this.read(benchmarkPath(projectKey, id), BenchmarkDetailSchema)
  }

  /** Lets the tries go on, or stops after the one that is at work. */
  async setBenchmark(projectKey: string, id: string, action: 'start' | 'stop'): Promise<BenchmarkDetail> {
    return this.send('POST', `${benchmarkPath(projectKey, id)}/${action}`, {}, BenchmarkDetailSchema)
  }

  /** Asks for the run of a try. */
  async startTry(
    projectKey: string,
    { id, tryId, clientId }: { id: string; tryId: string; clientId: string },
  ): Promise<StartedBenchmarkTry> {
    const path = `${benchmarkPath(projectKey, id)}/tries/${encodeURIComponent(tryId)}/start`
    return this.send('POST', path, { clientId }, StartedBenchmarkTrySchema)
  }

  /** Says how a try went. The platform can ask its AI provider for an opinion meanwhile. */
  async finishTry(
    projectKey: string,
    { id, tryId, ...input }: { id: string; tryId: string } & FinishBenchmarkTryInput,
  ): Promise<BenchmarkDetail> {
    const path = `${benchmarkPath(projectKey, id)}/tries/${encodeURIComponent(tryId)}/finish`
    const timeoutMs = Math.max(this.timeoutMs, JUDGE_TIMEOUT_MS)
    return this.understand(BenchmarkDetailSchema, await this.call('POST', path, { body: input, timeoutMs }))
  }

  async skipTry(projectKey: string, { id, tryId }: { id: string; tryId: string }): Promise<BenchmarkDetail> {
    const path = `${benchmarkPath(projectKey, id)}/tries/${encodeURIComponent(tryId)}/skip`
    return this.send('POST', path, {}, BenchmarkDetailSchema)
  }

  async addBenchmarkTask(projectKey: string, input: AddBenchmarkTaskInput): Promise<BenchmarkTask> {
    return this.send('POST', `${projectPath(projectKey)}/quality/tasks`, input, BenchmarkTaskSchema)
  }

  async agents(projectKey: string): Promise<AgentList> {
    return this.read(`${projectPath(projectKey)}/agents`, AgentListSchema)
  }

  async agent(projectKey: string, id: string): Promise<AgentDetail> {
    return this.read(`${projectPath(projectKey)}/agents/${encodeURIComponent(id)}`, AgentDetailSchema)
  }

  async skills(projectKey: string): Promise<SkillList> {
    return this.read(`${projectPath(projectKey)}/skills`, SkillListSchema)
  }

  async skill(projectKey: string, id: string): Promise<Skill> {
    return this.read(`${projectPath(projectKey)}/skills/${encodeURIComponent(id)}`, SkillSchema)
  }

  async searchMemory(projectKey: string, q: string, limit: number): Promise<MemorySearch> {
    const query = new URLSearchParams({ q, limit: String(limit) })
    return this.read(`${projectPath(projectKey)}/memory/search?${query}`, MemorySearchSchema)
  }

  async addMemory(projectKey: string, input: CreateMemoryInput): Promise<MemoryItem> {
    return this.send('POST', `${projectPath(projectKey)}/memory`, input, MemoryItemSchema)
  }

  /** The context package of a step that this window has. */
  async contextForStep(projectKey: string, runId: string, input: StepContextInput): Promise<ContextPackageWithTexts> {
    return this.send('POST', `${runPath(projectKey, runId)}/context`, input, ContextPackageWithTextsSchema)
  }

  /** The code and the knowledge that matter for a task. */
  async makeContext(projectKey: string, input: MakeContextInput): Promise<ContextPackageWithTexts> {
    return this.send('POST', `${projectPath(projectKey)}/context/packages`, input, ContextPackageWithTextsSchema)
  }

  async searchCode(
    projectKey: string,
    { q, limit, branch }: { q: string; limit: number; branch?: string },
  ): Promise<CodeSearchResult> {
    const query = new URLSearchParams({ q, limit: String(limit), ...(branch ? { branch } : {}) })
    return this.read(`${projectPath(projectKey)}/context/search?${query}`, CodeSearchResultSchema)
  }

  /** What a file or a symbol is related with. */
  async neighbours(projectKey: string, { path, symbol, branch }: CodeNeighboursQuery): Promise<CodeNeighbours> {
    const query = new URLSearchParams({ path, ...(symbol ? { symbol } : {}), ...(branch ? { branch } : {}) })
    return this.read(`${projectPath(projectKey)}/context/neighbours?${query}`, CodeNeighboursSchema)
  }

  /** The models that the coding agent and the chats can use. */
  async models(): Promise<AiModels> {
    return this.read('/ai/models', AiModelsSchema)
  }

  /** Sends one request of the coding agent to a model, and gives its answer as it is written. */
  askModel(projectKey: string, input: AskAgentModelInput, signal: AbortSignal): AsyncGenerator<AgentModelEvent> {
    return this.stream('POST', `${projectPath(projectKey)}/coding-agent/answers`, AgentModelEventSchema, signal, input)
  }

  /** The tools of remote MCP servers that the coding agent may use. */
  async agentServers(projectKey: string, ids: readonly string[]): Promise<AgentServers> {
    const path = `${projectPath(projectKey)}/coding-agent/tools?servers=${ids.map(encodeURIComponent).join(',')}`
    const timeoutMs = Math.max(this.timeoutMs, SERVER_TIMEOUT_MS)
    return this.understand(AgentServersSchema, await this.call('GET', path, { timeoutMs }))
  }

  /** Calls one of them. What changes something was agreed to before. */
  async callAgentTool(projectKey: string, input: CallAgentToolInput, signal?: AbortSignal): Promise<AgentToolResult> {
    const path = `${projectPath(projectKey)}/coding-agent/tools/call`
    const timeoutMs = Math.max(this.timeoutMs, SERVER_TIMEOUT_MS)
    const more = { body: input, timeoutMs, ...(signal ? { signal } : {}) }
    return this.understand(AgentToolResultSchema, await this.call('POST', path, more))
  }

  /** The rules of the project, and those that the person made for their own work. */
  async policies(projectKey: string): Promise<PolicyOverview> {
    return this.read(`${projectPath(projectKey)}/policies`, PolicyOverviewSchema)
  }

  async policyExceptions(projectKey: string): Promise<PolicyExceptionList> {
    return this.read(`${projectPath(projectKey)}/policies/exceptions`, PolicyExceptionListSchema)
  }

  async startChat(input: CreateChatSessionInput): Promise<ChatSession> {
    return this.send('POST', '/chat/sessions', input, ChatSessionSchema)
  }

  /** Says something to the assistant, and gives its answer as it is written. */
  chatTurn(sessionId: string, content: string, signal: AbortSignal): AsyncGenerator<ChatStreamEvent> {
    const path = `/chat/sessions/${encodeURIComponent(sessionId)}/turns`
    return this.stream('POST', path, ChatStreamEventSchema, signal, { content })
  }

  /** Approves or rejects a change the assistant wants to make. The assistant then goes on. */
  answerApproval(sessionId: string, answer: AnswerApprovalInput, signal: AbortSignal): AsyncGenerator<ChatStreamEvent> {
    const path = `/chat/sessions/${encodeURIComponent(sessionId)}/approvals`
    return this.stream('POST', path, ChatStreamEventSchema, signal, answer)
  }

  /** What changes on the platform, until the signal or the platform ends it. */
  events(signal: AbortSignal): AsyncGenerator<PlatformEvent> {
    return this.stream('GET', '/events', PlatformEventSchema, signal)
  }

  /** Revokes the token this client uses. */
  async revokeToken(): Promise<void> {
    await this.call('DELETE', '/tokens/current')
  }

  private async read<T>(path: string, schema: Schema<T>): Promise<T> {
    return this.understand(schema, await this.call('GET', path))
  }

  private async send<T>(method: 'POST' | 'PUT', path: string, body: object, schema: Schema<T>): Promise<T> {
    return this.understand(schema, await this.call(method, path, { body }))
  }

  private understand<T>(schema: Schema<T>, body: unknown): T {
    const answer = schema.safeParse(body)
    if (!answer.success) throw notThePlatform(this.url)
    return answer.data
  }

  /** The JSON of a successful answer. Undefined when there is none. */
  private async call(
    method: Method,
    path: string,
    { body, timeoutMs = this.timeoutMs, signal }: { body?: object; timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<unknown> {
    let response: Response
    let text: string
    try {
      const limit = AbortSignal.timeout(timeoutMs)
      response = await this.request(method, path, body, signal ? AbortSignal.any([signal, limit]) : limit)
      text = await response.text()
    } catch {
      throw this.noAnswer()
    }
    if (!response.ok) throw this.refusalOf(response, text)
    return parseJson(text)
  }

  /** The events of a stream. One this version does not know is left out. */
  private async *stream<T>(
    method: Method,
    path: string,
    schema: Schema<T>,
    signal: AbortSignal,
    body?: object,
  ): AsyncGenerator<T> {
    const silence = new AbortController()
    let timer = setTimeout(() => silence.abort(), this.timeoutMs)
    const heard = () => {
      clearTimeout(timer)
      timer = setTimeout(() => silence.abort(), SILENCE_MS)
    }
    try {
      const response = await this.request(method, path, body, AbortSignal.any([signal, silence.signal]))
      if (!response.ok) throw this.refusalOf(response, await response.text())
      if (!response.body) throw notThePlatform(this.url)
      heard()
      for await (const data of readEvents(response.body, heard)) {
        const event = schema.safeParse(parseJson(data))
        if (event.success) yield event.data
      }
    } catch (error) {
      if (signal.aborted) return
      throw error instanceof PlatformError ? error : this.noAnswer()
    } finally {
      clearTimeout(timer)
    }
  }

  private request(method: Method, path: string, body: object | undefined, signal: AbortSignal): Promise<Response> {
    return fetch(`${this.url}${API_BASE_PATH}${path}`, {
      method,
      headers: {
        ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
        [AUDIT_CLIENT_HEADER]: 'extension',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      // The token goes to the address the person gave, and nowhere else.
      redirect: 'error',
      signal,
    })
  }

  private noAnswer(): PlatformError {
    return new PlatformError('unreachable', `${this.url} does not answer.`)
  }

  private refusalOf({ status }: Response, text: string): PlatformError {
    if (status === 401) {
      return new PlatformError('refused', 'The access token is not valid. It may have expired or been revoked.')
    }
    const error = ApiErrorSchema.safeParse(parseJson(text)).data
    if (status >= 500 || status === 429) {
      const message = error?.message ?? `${this.url} is not available right now.`
      return new PlatformError('unreachable', message, error?.error)
    }
    return error ? new PlatformError('unexpected', error.message, error.error) : notThePlatform(this.url)
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'

const projectPath = (key: string) => `/projects/${encodeURIComponent(key)}`
const runPath = (key: string, runId: string) => `${projectPath(key)}/runs/${encodeURIComponent(runId)}`
const benchmarkPath = (key: string, id: string) => `${projectPath(key)}/quality/benchmarks/${encodeURIComponent(id)}`
const sessionPath = (key: string, id: string) => `${projectPath(key)}/debug/sessions/${encodeURIComponent(id)}`

const notThePlatform = (url: string) =>
  new PlatformError('unexpected', `${url} did not answer as an ADLC API of this version. Check the platform URL.`)

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
