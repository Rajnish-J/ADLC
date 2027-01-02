// A platform on this computer that knows some tokens.
import { createHash } from 'node:crypto'
import { createServer, type IncomingHttpHeaders, type RequestListener, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  ACCESS_TOKEN_PREFIX,
  AddBenchmarkTaskInputSchema,
  AskAgentModelInputSchema,
  DEFAULT_BOARD_COLUMNS,
  type AddBenchmarkTaskInput,
  type AgentDetail,
  type AgentModelEvent,
  type AgentServers,
  type CallAgentToolInput,
  type PolicyException,
  type PolicyRule,
  type Skill,
  type AiModels,
  type AskAgentModelInput,
  type AnswerApprovalInput,
  EvidenceBatchSchema,
  evidenceSettingsOf,
  checkPasses,
  GetValuesInputSchema,
  HarnessWindowInputSchema,
  LinkRepositoryInputSchema,
  isExtendedEvidence,
  ReportChangesInputSchema,
  ReportCheckInputSchema,
  ReportEnvironmentInputSchema,
  StillRunningInputSchema,
  StepContextInputSchema,
  TestReportSchema,
  type ChatStreamEvent,
  type ContextPackageWithTexts,
  type DebugSessionDetail,
  type EvidenceBatch,
  type McpServer,
  type PlatformEvent,
  type GitHubAuthorization,
  type ProjectRole,
  type ReportChangesInput,
  type ReportCheckInput,
  type ReportEnvironmentInput,
  type StillRunningInput,
  type ThisComputer,
  type Scorecard,
  type SignInComputerInput,
  type StartRunInput,
  type Story,
  type SubmitAssignmentInput,
  type SyncCatalogInput,
  type TestReport,
} from '@adlc/contracts'
import { PlatformError } from '../platform/client.js'
import { receiptOf } from './debug.js'
import { savedTask, type FakeBenchmark } from './benchmarks.js'
import { SPEC, type FakeRun } from './runs.js'

/** Made up. Built from the prefix, so that secret scanners do not take it for a real token. */
export const TOKEN = `${ACCESS_TOKEN_PREFIX}for-tests`
export const WEB_URL = 'https://adlc.example.com'
export const ME = {
  user: {
    id: '3f0f3c58-6a3c-4e0b-9d5c-0a4d1a6f6f01',
    email: 'ada@example.com',
    displayName: 'Ada',
    avatarUrl: null,
    orgRole: 'member' as const,
  },
  organization: { id: '3f0f3c58-6a3c-4e0b-9d5c-0a4d1a6f6f02', name: 'Demo', slug: 'demo' },
}

export const gitHubAccount = (more: Partial<GitHubAuthorization> = {}): GitHubAuthorization => ({
  userId: ME.user.id,
  githubAccountId: '583231',
  kind: 'pat',
  login: 'octocat',
  hint: 'abcd',
  expiresAt: null,
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  ...more,
})

export const projectWith = (key: string, name: string, role: ProjectRole) => ({
  project: {
    id: `3f0f3c58-6a3c-4e0b-9d5c-0a4d1a6f${key.length.toString().padStart(4, '0')}`,
    key,
    name,
    description: '',
    settings: {} as Record<string, unknown>,
    archivedAt: null,
    createdAt: '2026-12-01T08:00:00.000Z',
  },
  role,
})

const TIME = '2026-12-01T08:00:00.000Z'
const idOf = (number: number) => `3f0f3c58-6a3c-4e0b-9d5c-0a4d1a7${number.toString().padStart(5, '0')}`

export const storyWith = (number: number, title: string, more: Partial<Story> = {}): Story => ({
  id: idOf(number),
  projectId: projectWith('DEMO', '', 'lead').project.id,
  key: `DEMO-${number}`,
  number,
  title,
  description: '',
  status: 'in_progress',
  priority: 'medium',
  assignee: null,
  labels: [],
  acceptanceCriteria: [],
  isBlocked: false,
  blockedReason: null,
  dueDate: null,
  rank: number,
  version: 1,
  createdBy: null,
  createdAt: TIME,
  updatedAt: TIME,
  ...more,
})

export const workflowWith = (number: number, name: string, isDefault = false) => ({
  id: idOf(900 + number),
  projectId: null,
  name,
  description: '',
  isDefault,
  version: 1,
  createdAt: TIME,
  source: 'builtin' as const,
})
export const CHAT_ID = idOf(800)

export async function listen(handler: RequestListener) {
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}

export async function startPlatform() {
  const tokens = new Set([TOKEN])
  const listeners = new Set<ServerResponse>()
  const requests: { method: string; path: string; headers: IncomingHttpHeaders }[] = []
  const platform = {
    tokens,
    /** The codes for the browser sign-in, with the challenge that each belongs to. */
    codes: new Map<string, string>(),
    requests,
    /** The ways to sign in. Undefined is a server from before #243. */
    signIn: undefined as string[] | undefined,
    /** The GitHub account of the person, and each token of GitHub that was saved. Undefined is an older server. */
    gitHub: undefined as GitHubAuthorization | null | undefined,
    gitHubTokens: [] as string[],
    projects: [projectWith('DEMO', 'Demo', 'lead')],
    /** Every sync the platform took. */
    synced: [] as { key: string; input: SyncCatalogInput }[],
    /** What a sync is refused with. */
    syncRefusal: null as { status: number; error: string; message: string } | null,
    runs: [] as FakeRun[],
    /** Makes the run that somebody starts. */
    onStart: null as ((input: StartRunInput) => FakeRun) | null,
    /** The harnesses of each open window. */
    windows: new Map<string, string[]>(),
    stories: [] as Story[],
    /** The repository of the project, as owner/name. */
    repository: null as string | null,
    workflows: [workflowWith(1, 'Fix', true)],
    /** Of every workflow. */
    workflowSpec: SPEC,
    /** Undefined: there is none for the person. */
    scorecard: undefined as Scorecard | undefined,
    benchmark: null as FakeBenchmark | null,
    /** Each task for benchmarks that was saved. */
    benchmarkTasks: [] as AddBenchmarkTaskInput[],
    /** What the assistant says to a message, and to an answer on a card. */
    onChat: (() => [{ type: 'done', reason: 'complete' }]) as (
      said: { content: string } | AnswerApprovalInput,
    ) => ChatStreamEvent[],
    chats: [] as { projectId: string | null }[],
    models: {
      configured: true,
      models: [{ id: 'small' }, { id: 'large', contextWindow: 400_000 }],
      defaultModel: 'small',
      contextWindow: 50_000,
    } as AiModels,
    /** What the model says to each request of the coding agent. */
    onAgent: (() => [
      { type: 'text', text: 'Done.' },
      { type: 'done', model: 'small', cut: false, usage: null },
    ]) as (input: AskAgentModelInput) => AgentModelEvent[],
    /** The agents and the skills of the project. */
    agents: [] as AgentDetail[],
    skills: [] as Skill[],
    /** What the platform knows about the remote MCP servers, and each call of one of their tools. */
    agentServers: [] as AgentServers['servers'],
    agentCalls: [] as CallAgentToolInput[],
    /** The rules of the project, and the exceptions from them. */
    rules: [] as PolicyRule[],
    exceptions: [] as PolicyException[],
    /** The MCP servers of the organization. */
    mcpServers: [] as McpServer[],
    /** Each batch of evidence that was taken. */
    evidence: [] as EvidenceBatch[],
    /** Each report of what a run changed. */
    changes: [] as ReportChangesInput[],
    /** Each test run that was taken. */
    testRuns: [] as TestReport[],
    /** The stored values of variables, and the names that were asked for each time. */
    variables: {} as Record<string, string>,
    askedValues: [] as string[][],
    /** Each check of the environment, and the latest state of each one that runs. */
    checks: [] as ReportCheckInput[],
    environments: new Map<string, ReportEnvironmentInput>(),
    /** Each time a computer said what still runs there. */
    stillRunning: [] as StillRunningInput[],
    /** The computer that the windows are on. */
    computers: new Map<string, ThisComputer>(),
    /** The context package of each step. Without one, the code is not in the index. */
    context: null as ContextPackageWithTexts | null,
    debugSessions: [] as DebugSessionDetail[],
    /** Tells everybody who listens. */
    tell: (event: PlatformEvent) => {
      for (const listener of listeners) listener.write(`event: platform\ndata: ${JSON.stringify(event)}\n\n`)
    },
    /** Answers 503 to everything. */
    isDown: false,
    url: '',
    close: async () => {},
  }
  const server = await listen(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += String(chunk)
    const { method = '', url: path = '', headers } = request
    requests.push({ method, path, headers })
    const send = (status: number, body?: object) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(body && JSON.stringify(body))
    }
    const token = headers.authorization?.replace('Bearer ', '') ?? ''
    if (platform.isDown) send(503, { error: 'unavailable', message: 'The database is away.' })
    else if (method === 'GET' && path === '/api/v1/sign-in') send(200, { webUrl: WEB_URL, signIn: platform.signIn })
    else if (method === 'POST' && path === '/api/v1/sign-in/computer') {
      const { code, verifier } = JSON.parse(text) as SignInComputerInput
      if (platform.codes.get(code) !== createHash('sha256').update(verifier).digest('base64url')) {
        return send(400, { error: 'invalid_code', message: 'This sign-in was used already.' })
      }
      platform.codes.delete(code)
      const made = `sdlc_pat_${code}`
      tokens.add(made)
      const accessToken = { id: idOf(950), kind: 'computer', name: 'PC', hint: made.slice(0, 13), createdAt: TIME }
      send(201, { token: made, accessToken: { ...accessToken, lastUsedAt: null, expiresAt: null } })
    } else if (!tokens.has(token)) send(401, { error: 'unauthorized', message: 'Sign in again.' })
    else if (method === 'GET' && path === '/api/v1/me') send(200, { ...ME, capabilities: ['new:one'], preferences: {} })
    else if (method === 'GET' && path === '/api/v1/platform') send(200, { webUrl: WEB_URL })
    else if (path === '/api/v1/me/github-authorization' && platform.gitHub !== undefined) {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(platform.gitHub))
    } else if (method === 'PUT' && path === '/api/v1/me/github-authorization/token') {
      const { token } = JSON.parse(text) as { token: string }
      if (token.endsWith('bad'))
        return send(422, { error: 'github_token_refused', message: 'GitHub does not know it.' })
      platform.gitHubTokens.push(token)
      platform.gitHub = gitHubAccount({ hint: token.slice(-4) })
      send(200, platform.gitHub)
    } else if (method === 'GET' && path === '/api/v1/projects') send(200, { projects: platform.projects })
    else if (method === 'POST' && path.endsWith('/catalog/sync')) {
      if (platform.syncRefusal) {
        const { status, ...body } = platform.syncRefusal
        return send(status, body)
      }
      const input = JSON.parse(text) as SyncCatalogInput
      platform.synced.push({ key: path.split('/')[4]!, input })
      send(200, { agents: input.files.length, skills: 0, added: input.files.length, updated: 0, removed: 0 })
    } else if (method === 'DELETE' && path === '/api/v1/tokens/current') {
      tokens.delete(token)
      send(204)
    } else if (method === 'GET' && path === '/api/v1/events') {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write('data: {"type":"ready"}\n\n')
      listeners.add(response)
      response.on('close', () => listeners.delete(response))
    } else if (method === 'GET' && path === '/api/v1/projects/DEMO/repository' && !platform.repository) {
      response.writeHead(200, { 'content-type': 'application/json' }).end('null')
    } else {
      try {
        const answer = workspaceAnswer(platform, method, path, text ? (JSON.parse(text) as object) : {})
        if (answer === undefined) send(404, { error: 'not_found', message: 'There is nothing here.' })
        else if (Array.isArray(answer)) {
          response.writeHead(200, { 'content-type': 'text/event-stream' })
          response.end(answer.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''))
        } else if (answer === null) send(204)
        else send(200, answer)
      } catch (error) {
        if (!(error instanceof PlatformError)) throw error
        send(409, { error: error.code, message: error.message })
      }
    }
  })
  return Object.assign(platform, server)
}

type FakePlatform = Pick<
  Awaited<ReturnType<typeof startPlatform>>,
  | 'runs'
  | 'onStart'
  | 'windows'
  | 'stories'
  | 'repository'
  | 'workflows'
  | 'workflowSpec'
  | 'scorecard'
  | 'benchmark'
  | 'benchmarkTasks'
  | 'onChat'
  | 'chats'
  | 'models'
  | 'onAgent'
  | 'mcpServers'
  | 'agents'
  | 'skills'
  | 'agentServers'
  | 'agentCalls'
  | 'rules'
  | 'exceptions'
  | 'evidence'
  | 'changes'
  | 'testRuns'
  | 'checks'
  | 'variables'
  | 'askedValues'
  | 'environments'
  | 'stillRunning'
  | 'computers'
  | 'context'
  | 'debugSessions'
  | 'projects'
>

/** What the endpoints for runs, stories and chats answer: JSON, a stream, null for no content, undefined for 404. */
function workspaceAnswer(
  platform: FakePlatform,
  method: string,
  path: string,
  body: object,
): object | object[] | null | undefined {
  const { runs, windows, stories } = platform
  const route = `${method} ${path.replace('/api/v1', '').split('?')[0]}`
  const match = (pattern: RegExp) => pattern.exec(route)
  const storyOf = (run: FakeRun) => stories.find(({ id }) => id === run.run.storyId)

  const window = match(/^(PUT|DELETE) \/harness-windows\/([\w-]+)$/)
  if (window) {
    if (method === 'PUT') {
      const { harnesses, computer } = HarnessWindowInputSchema.parse(body)
      windows.set(window[2]!, harnesses)
      if (computer) platform.computers.set(computer.key, computer)
    } else windows.delete(window[2]!)
    return null
  }
  if (route === 'PUT /me/computers/running') {
    platform.stillRunning.push(StillRunningInputSchema.parse(body))
    return null
  }
  if (route === 'GET /me/runs') {
    return {
      runs: runs.map((run) => {
        const story = storyOf(run)
        return {
          run: run.run,
          projectKey: run.projectKey,
          story: story ? { key: story.key, title: story.title } : null,
        }
      }),
    }
  }
  if (route === 'GET /ai/models') return platform.models
  if (route === 'GET /mcp/servers') return { servers: platform.mcpServers, canStoreCredentials: true }
  if (route === 'GET /me/stories') return { stories: stories.filter(({ assignee }) => assignee?.id === ME.user.id) }
  if (route === 'POST /chat/sessions') {
    const { projectId } = body as { projectId: string | null }
    platform.chats.push({ projectId })
    const more = { archivedAt: null, createdAt: TIME, updatedAt: TIME }
    const setup = { model: null, mode: 'normal', attachments: [], selectTools: true }
    return { id: CHAT_ID, title: 'New chat', assistant: 'default', projectId, ...setup, pinnedAt: null, ...more }
  }
  if (match(/^POST \/chat\/sessions\/[\w-]+\/(turns|approvals)$/)) {
    return route.includes(CHAT_ID) ? platform.onChat(body as { content: string }) : undefined
  }
  const inProject = match(/^\w+ \/projects\/DEMO(\/.*)$/)?.[1]
  if (inProject === undefined) return undefined
  if (inProject === '/coding-agent/answers') return platform.onAgent(AskAgentModelInputSchema.parse(body))
  if (inProject === '/workflows') return { workflows: platform.workflows }
  if (inProject?.startsWith('/workflows/')) {
    const workflow = platform.workflows.find(({ id }) => inProject.endsWith(id))
    return workflow && { ...workflow, spec: platform.workflowSpec }
  }
  if (inProject === '/coding-agent/tools') {
    const ids = new URLSearchParams(path.split('?')[1]).get('servers')!.split(',')
    return { servers: platform.agentServers.filter(({ id }) => ids.includes(id)) }
  }
  if (inProject === '/coding-agent/tools/call') {
    const call = body as CallAgentToolInput
    platform.agentCalls.push(call)
    return { text: `Did ${call.tool}.`, isError: false }
  }
  if (inProject === '/policies') {
    const none = { rules: [], version: 0, updatedAt: null, updatedBy: null }
    return { platform: [], project: { ...none, rules: platform.rules }, mine: none, overruled: [] }
  }
  if (inProject === '/policies/exceptions') return { exceptions: platform.exceptions }
  if (inProject === '/agents') return { agents: platform.agents }
  if (inProject === '/skills') return { skills: platform.skills }
  const catalogId = /^\/(?:agents|skills)\/([\w-]+)$/.exec(inProject)?.[1]
  if (catalogId) return [...platform.agents, ...platform.skills].find(({ id }) => id === catalogId)
  if (inProject === '/quality/scorecard') return platform.scorecard
  if (inProject === '/environment/checks') {
    const input = ReportCheckInputSchema.parse(body)
    platform.checks.push(input)
    const passed = checkPasses(input.items)
    const run = runs.find((one) => one.run.id === input.run?.id)
    if (run && passed) run.waitsForEnvironment = false
    const { folderName, items } = input
    return {
      id: idOf(600),
      computerId: idOf(601),
      runId: run?.run.id ?? null,
      folderName,
      passed,
      items,
      checkedAt: TIME,
    }
  }
  if (inProject === '/environment/variables') {
    const variables = Object.keys(platform.variables).map((name) => ({
      ...{ name, isSecret: true, value: null, valueChangedAt: TIME },
    }))
    return { variables, canStore: true, lostAccess: [] }
  }
  if (inProject === '/environment/variables/values') {
    const { names } = GetValuesInputSchema.parse(body)
    platform.askedValues.push(names)
    const values = names.flatMap((name) => {
      const value = platform.variables[name]
      return value === undefined ? [] : [{ name, value }]
    })
    return { values }
  }
  const environmentId = /^\/environment\/running\/([\w-]+)$/.exec(inProject)?.[1]
  if (environmentId) {
    platform.environments.set(environmentId, ReportEnvironmentInputSchema.parse(body))
    return null
  }
  if (inProject === '/quality/tasks') {
    const input = AddBenchmarkTaskInputSchema.parse(body)
    platform.benchmarkTasks.push(input)
    return savedTask(input)
  }
  if (inProject === '/quality/benchmarks') {
    const detail = platform.benchmark?.detail()
    if (!detail) return { benchmarks: [] }
    const { tasks, ...benchmark } = detail.benchmark
    const setups = detail.setups.map(({ label }) => label)
    return { benchmarks: [{ ...benchmark, setups, taskCount: tasks.length, tryCount: 1, doneCount: 0 }] }
  }
  const [, benchmarkId, rest = ''] = /^\/quality\/benchmarks\/([\w-]+)(\/.*)?$/.exec(inProject) ?? []
  if (benchmarkId) return benchmarkId === platform.benchmark?.id ? platform.benchmark.answer(rest, body) : undefined
  if (inProject === '/board') {
    const board = { id: idOf(700), projectId: idOf(701), name: 'Board', isDefault: true }
    return { board: { ...board, columns: DEFAULT_BOARD_COLUMNS, createdAt: TIME, updatedAt: TIME }, stories, links: [] }
  }
  const number = /^\/stories\/(\d+)$/.exec(inProject)?.[1]
  if (number) {
    const story = stories.find((one) => one.number === Number(number))
    return story && { story, links: [] }
  }
  if (inProject === '/repository') {
    if (method === 'POST') platform.repository = new URL(LinkRepositoryInputSchema.parse(body).url).pathname.slice(1)
    const [owner, name] = platform.repository?.split('/') ?? []
    return {
      ...{ id: idOf(800), projectId: idOf(801), provider: 'github', owner, name, defaultBranch: null },
      ...{ defaultBranchPinned: false, connectionId: null, status: 'queued', lastSyncedAt: null, lastError: null },
      ...{ createdById: ME.user.id, createdAt: TIME, updatedAt: TIME },
    }
  }
  if (route.startsWith('POST') && inProject === '/runs') {
    const input = body as StartRunInput
    if (!windows.has(input.clientId ?? '')) {
      throw new PlatformError('unexpected', 'No open VS Code window has these harnesses.', 'missing_harnesses')
    }
    const run = platform.onStart!(input)
    runs.unshift(run)
    return run.run
  }
  if (route.startsWith('GET') && inProject === '/debug/sessions') {
    return { sessions: platform.debugSessions.slice(0, 1), nextCursor: null }
  }
  if (/^\/debug\/sessions\/[\w-]+\/similar$/.test(inProject)) return { isSearched: false, items: [] }
  const sessionId = /^\/debug\/sessions\/([\w-]+)$/.exec(inProject)?.[1]
  if (sessionId) return platform.debugSessions.find(({ session }) => session.id === sessionId)
  const [, runId, action = '', assignmentId = ''] =
    /^\/runs\/([\w-]+)(?:\/(claim|next|assignments|evidence|changes|test-runs|context|history)(?:\/([\w-]+)\/submit)?)?$/.exec(
      inProject,
    ) ?? []
  const run = runs.find((one) => one.run.id === runId)
  if (!run) return undefined
  const { clientId = '', harness = '' } = body as { clientId?: string; harness?: string }
  if (action === 'history') return { text: 'The payment test failed twice.' }
  if (action === 'claim') {
    if (run.run.fromStepId !== null && !(body as { restored?: true }).restored) {
      throw new PlatformError('unexpected', 'Its files have to be restored first.', 'not_restored')
    }
    return run.claim(clientId)
  }
  if (action === 'next') return run.next(clientId, harness)
  if (action === 'context') {
    StepContextInputSchema.parse(body)
    if (!platform.context) throw new PlatformError('unexpected', 'There is no index yet.', 'code_not_indexed')
    return platform.context
  }
  if (action === 'evidence') {
    const batch = EvidenceBatchSchema.parse(body)
    const settings = platform.projects.find(({ project }) => project.key === run.projectKey)!.project.settings
    if (evidenceSettingsOf(settings).evidenceCapture === 'basic' && batch.items.some(isExtendedEvidence)) {
      throw new PlatformError('unexpected', 'This project does not record this.', 'capture_off')
    }
    platform.evidence.push(batch)
    return { added: batch.items.length }
  }
  if (action === 'changes') {
    const report = ReportChangesInputSchema.parse(body)
    const settings = platform.projects.find(({ project }) => project.key === run.projectKey)!.project.settings
    if (evidenceSettingsOf(settings).evidenceCapture === 'basic' && report.patch !== undefined) {
      throw new PlatformError('unexpected', 'This project does not record this.', 'capture_off')
    }
    platform.changes.push(report)
    return null
  }
  if (action === 'test-runs') {
    const report = TestReportSchema.parse(body)
    const settings = platform.projects.find(({ project }) => project.key === run.projectKey)!.project.settings
    const hasText = report.command !== undefined || report.results.some(({ error, stack }) => error || stack)
    if (evidenceSettingsOf(settings).evidenceCapture === 'basic' && hasText) {
      throw new PlatformError('unexpected', 'This project does not record this.', 'capture_off')
    }
    platform.testRuns.push(report)
    return receiptOf(run.run.id, report)
  }
  if (action === 'assignments') {
    run.submit(assignmentId, body as SubmitAssignmentInput)
    return null
  }
  return run.detail()
}
