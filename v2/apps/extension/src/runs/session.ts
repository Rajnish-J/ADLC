// One run that this window works on. It knows whose turn it is, gives out the steps and hands in their results. The
// orchestrator decides what comes next, and this only asks: it gives a step again until its result is in, so nothing is
// lost when VS Code closes. Knows nothing about VS Code.
import {
  DEFAULT_TOOL_GROUPS,
  SlugSchema,
  type CreateMemoryInput,
  type HarnessAssignment,
  type LayeredRule,
  type PendingApproval,
  type Run,
  type RunChecks,
  type RunStatus,
  type SkillUse,
  type SubmitAssignmentInput,
  type ToolGroup,
} from '@adlc/contracts'
import type { Activity } from '../mcp/hooks.js'
import {
  limited,
  toolGroupsOf,
  type CompletedStep,
  type ContextActions,
  type DebugActions,
  type EnvironmentActions,
  type MemoryNote,
  type ToolActions,
} from '../mcp/tools.js'
import { PlatformError, type PlatformClient } from '../platform/client.js'
import { pause } from '../platform/liveEvents.js'
import { toolText, type Turn } from './brief.js'
import type { CallPlatform, Materials } from './material.js'

export type SessionClient = Pick<
  PlatformClient,
  'run' | 'nextAssignment' | 'submitAssignment' | 'searchMemory' | 'addMemory' | 'runHistory'
>

/** What a session asks of VS Code. */
export interface SessionHost {
  /** Opens a harness, which then asks for its step. */
  open(harness: string): Promise<void>
  /** A plan or a result waits for a person. */
  offerReview(pending: PendingApproval): void
  /** A step is ready, but the harness stopped asking. */
  offerContinue(harness: string): void
  /** The harness was opened but never used the tools. */
  offerFiles(harness: string): void
  /** The run is over. */
  ended(status: RunStatus): void
  /** Nobody needs the session any more. */
  closed(): void
}

/** What was seen of a harness's work on its step. */
export interface ActivityLog {
  readonly current: Activity
  reset(): void
}

export interface SessionTimes {
  /** How long the next-step tool waits for a step. Below the minute that Codex allows a tool. */
  waitMs: number
  /** How often the orchestrator is asked while waiting. Events make it sooner. */
  pollMs: number
  tickMs: number
  /** After this, a harness that was opened and said nothing is not connected. */
  contactMs: number
  /** After this, a harness that said nothing has stopped. */
  quietMs: number
  /** How long the harnesses can still hear that the run is over. */
  graceMs: number
  /** Lets the last answer go out before the server closes. */
  lastAnswerMs: number
}
export const SESSION_TIMES: SessionTimes = {
  waitMs: 45_000,
  pollMs: 10_000,
  tickMs: 15_000,
  contactMs: 120_000,
  quietMs: 60_000,
  graceMs: 60_000,
  lastAnswerMs: 2_000,
}
/** After so many waits in a row a harness ends its turn. Each costs it a request to its model. */
const WAITS_MAX = 10
const CHANGED_FILES_MAX = 2_000
const PATH_MAX = 1_000
/** What a memory search takes. */
const QUERY_MAX = 1_000
/** How many memory items a harness without tools gets with a step. */
const PREPARED_ITEMS = 8

/** What a step has to do without when it does not get a group of tools. */
const WITHOUT: Partial<Record<ToolGroup, string>> = {
  memory: 'the memory of the project',
  context: 'the tools for code. Search the files yourself',
  environment: 'the tools for the environment: the project does not describe it',
}

export const ENDED: ReadonlySet<RunStatus> = new Set(['completed', 'failed', 'cancelled', 'expired'])

/** Something the harness did wrong. Its message is for the harness. */
export class StepRefused extends Error {}

/** The text for a harness about something that went wrong. */
export function explainToHarness(error: unknown): string {
  if (error instanceof StepRefused) return error.message
  if (!(error instanceof PlatformError)) return 'Something went wrong in VS Code. Try again once, then stop.'
  if (error.failure === 'unreachable') return `${error.message} Wait a little and try again.`
  if (error.failure === 'refused') return `${error.message} Stop here, and ask the person to sign in again.`
  return error.message
}

export interface SessionOptions {
  run: Pick<Run, 'id' | 'harness' | 'storyId'>
  projectKey: string
  /** The id of this window. */
  clientId: string
  /** The harness to ask for first. */
  firstHarness: string
  /** A run from before a restart. The harness may still be there, so it is not opened without asking. */
  isResumed?: boolean
  call: CallPlatform<SessionClient>
  materials: Pick<Materials, 'prepare'>
  host: SessionHost
  /** What was seen of a harness. Only Claude Code and the coding agent of ADLC report that. */
  activityOf?: (harness: string) => ActivityLog | undefined
  /** What a harness can do about the tests of the project. Null without a folder to run them in. */
  debug?: DebugActions
  /** The code that matters for a step, and the tools to find more. */
  context?: ContextActions & {
    /** Writes the file for a step, and gives its path. Null when there is none. It does not fail, nor take long. */
    forStep(assignment: HarnessAssignment): Promise<string | null>
  }
  /** What a harness can do about the environment of the project. */
  environment?: EnvironmentActions
  /** The run waits until its environment is ready: looks whether it is. True when the run can go on. */
  prepareEnvironment?: () => Promise<boolean>
  /** Stands for every file as it is now. Null when that is not known. */
  treeHash?: () => Promise<string | null>
  /** What changed in the run, and what was found in it, for the rules of the project. Null when it is not known. */
  checks?: (harness: string) => Promise<RunChecks | null>
  /** A step begins. The harness gets it after this. */
  onStepStarted?: (stepId: string) => Promise<void>
  /** A step is about to be handed in. Gives the files that changed in it, whoever changed them. */
  onStepEnded?: (stepId: string) => Promise<string[]>
  times?: Partial<SessionTimes>
  /** The step of the harness needs other groups of tools than before. */
  onToolsChanged?: (harness: string) => void
}

export class RunSession {
  private readonly times: SessionTimes
  /** Whose turn it is. Null until the first step is known. */
  private turn: string | null = null
  /** The step the harness works on. */
  private given: HarnessAssignment | null = null
  /** The groups of tools of the latest step of each harness. */
  private readonly groups = new Map<string, readonly ToolGroup[]>()
  private endedAs: RunStatus | null = null
  private readonly stop = new AbortController()
  /** Rings when something about the run changed. */
  private bell = new AbortController()
  /** How many requests for a step are open. */
  private asking = 0
  private waits = 0
  private openedAt = 0
  private heardAt = 0
  /** The harness that ends its turn knows that a step may come later. */
  private hasStopped = false
  private readonly offered = new Set<string>()
  private timer: NodeJS.Timeout | undefined
  private refreshing: Promise<void> | null = null
  private refreshAgain = false

  constructor(private readonly options: SessionOptions) {
    this.times = { ...SESSION_TIMES, ...options.times }
  }

  get runId(): string {
    return this.options.run.id
  }

  /** Whose turn it is. Null until the first step is known. */
  get harness(): string | null {
    return this.turn
  }

  /** The step that a harness works on now. */
  get stepId(): string | null {
    return this.given?.stepId ?? null
  }

  /** The rules that hold for that step. */
  get rules(): readonly LayeredRule[] {
    return this.given?.rules ?? []
  }

  get isEnded(): boolean {
    return this.endedAs !== null
  }

  /** Finds the first step and opens its harness. */
  async start(): Promise<void> {
    this.timer = setInterval(() => void this.tick(), this.times.tickMs)
    await this.refresh()
  }

  /** Call it when the run changed. */
  refresh(): Promise<void> {
    this.ring()
    if (this.refreshing) {
      this.refreshAgain = true
      return this.refreshing
    }
    this.refreshing = this.look().finally(() => {
      this.refreshing = null
      if (!this.refreshAgain) return
      this.refreshAgain = false
      void this.refresh()
    })
    return this.refreshing
  }

  /** The harness ended its turn. It is not listening now. */
  harnessStopped(harness: string): void {
    if (harness === this.turn) this.hasStopped = true
  }

  /** The person opened the harness again. */
  async reopen(harness: string): Promise<void> {
    this.turn = harness
    await this.open(harness)
  }

  dispose(): void {
    clearInterval(this.timer)
    this.stop.abort()
    this.ring()
  }

  /** What the harness does next. Waits a while when that is not known. */
  async next(harness: string, signal: AbortSignal): Promise<Turn> {
    this.heard(harness)
    const until = Date.now() + this.times.waitMs
    this.asking++
    try {
      for (;;) {
        const { bell } = this
        const answer = await this.ask(harness)
        if (answer.status !== 'wait') this.waits = 0
        if (answer.status === 'assignment') {
          const { assignment } = answer
          const [material, contextFile = null] = await Promise.all([
            this.options.materials.prepare(assignment),
            this.options.context?.forStep(assignment),
            this.options.onStepStarted?.(assignment.stepId).catch(() => {}),
          ])
          this.turn = harness
          this.give(assignment)
          return { kind: 'step', assignment, material, contextFile }
        }
        if (answer.status === 'handoff') {
          await this.passTo(answer.harness)
          return { kind: 'handoff', to: answer.harness }
        }
        if (answer.status === 'done') {
          this.finish(answer.runStatus)
          this.closeAfter(this.times.lastAnswerMs)
          return { kind: 'done', runStatus: answer.runStatus }
        }
        const left = until - Date.now()
        if (left <= 0 || signal.aborted || this.stop.signal.aborted) {
          const isLong = ++this.waits >= WAITS_MAX
          if (isLong) {
            this.waits = 0
            this.harnessStopped(harness)
          }
          return { kind: 'wait', runStatus: answer.runStatus, isLong }
        }
        await pause(Math.min(left, this.times.pollMs), AbortSignal.any([signal, this.stop.signal, bell.signal]))
      }
    } finally {
      this.asking--
      // After a handoff it is the turn of a harness that did not say anything yet.
      if (harness === this.turn) this.heardAt = Date.now()
    }
  }

  async submitPlan(harness: string, assignmentId: string, plan: string): Promise<void> {
    this.heard(harness)
    const assignment = await this.assignment(harness, assignmentId)
    if (assignment.phase !== 'plan') {
      throw new StepRefused('This step has its plan already. Do it, then hand in the result.')
    }
    await this.submit(assignment, { plan, ...this.options.activityOf?.(harness)?.current.usage })
  }

  async complete(harness: string, step: CompletedStep): Promise<void> {
    this.heard(harness)
    const { assignmentId, summary, error } = step
    if ((summary === undefined) === (error === undefined)) {
      throw new StepRefused('Give a summary, or an error when the step cannot be done. Not both.')
    }
    const assignment = await this.assignment(harness, assignmentId)
    if (assignment.phase === 'plan' && summary !== undefined) {
      throw new StepRefused('This step needs a plan first. Hand in the plan, then ask for the next step.')
    }
    const log = this.options.activityOf?.(harness)
    const found = (await this.options.onStepEnded?.(assignment.stepId).catch(() => [])) ?? []
    const treeHash = summary === undefined ? null : await this.codeAfter(assignment)
    // The run goes on after some errors, and then the rules look at what changed until then.
    const isChecked = summary !== undefined || (assignment.phase === 'execute' && assignment.goesOn === true)
    const checks = isChecked ? await this.checksAfter(harness) : null
    await this.submit(assignment, {
      ...(summary === undefined ? { error: error! } : { output: summary }),
      ...(treeHash ? { treeHash } : {}),
      ...(checks ? { checks } : {}),
      ...workOf(step, log, found),
    })
    log?.reset()
  }

  /** What a gate compares with the tests that ran. Without it the gate says that it could not check them. */
  private async codeAfter({ toolGroups }: HarnessAssignment): Promise<string | null> {
    // Only a project that says how it is tested has the tools for it. For any other this would be time lost.
    if (!toolGroupsOf(toolGroups).includes('debug')) return null
    return (await this.options.treeHash?.().catch(() => null)) ?? null
  }

  /** Without it, the platform stops the run. So it is tried again: git can be busy for a moment. */
  private async checksAfter(harness: string): Promise<RunChecks | null> {
    const { checks } = this.options
    if (!checks) return null
    const look = () => checks(harness).catch(() => null)
    return (await look()) ?? (await look())
  }

  /** The groups of tools for the step of a harness. The default ones before it has a step. */
  toolGroupsFor(harness: string): readonly ToolGroup[] {
    return this.groups.get(harness) ?? toolGroupsOf(undefined)
  }

  /** What the team knows about the task of a step, for a harness without tools. Null when there is nothing. */
  async memoryFor({ task, toolGroups }: Pick<HarnessAssignment, 'task' | 'toolGroups'>): Promise<string | null> {
    const query = task.trim().slice(0, QUERY_MAX).trim()
    if (!query || !toolGroupsOf(toolGroups).includes('memory')) return null
    return this.findMemory(query, PREPARED_ITEMS, 'The web app has the rest, on the Memory page of the project.')
  }

  /** Why something failed in this run, for a harness without tools. Null when nothing did, or when it is solved. */
  async diagnosisFor({ toolGroups }: Pick<HarnessAssignment, 'toolGroups'>): Promise<string | null> {
    if (!toolGroupsOf(toolGroups).includes('debug')) return null
    return (await this.options.debug?.latestDiagnosis()) ?? null
  }

  /** What was tried before, for a harness without tools. Null when there is nothing to tell. */
  async historyFor({ toolGroups }: Pick<HarnessAssignment, 'toolGroups'>): Promise<string | null> {
    return toolGroupsOf(toolGroups).includes('recordings') ? this.history() : null
  }

  /** Whether everything is there that the project needs, for a harness without tools. Null when nobody wrote down what. */
  async environmentFor({ toolGroups }: Pick<HarnessAssignment, 'toolGroups'>): Promise<string | null> {
    if (!toolGroupsOf(toolGroups).includes('environment')) return null
    return (await this.options.environment?.checkEnvironment()) ?? null
  }

  private async history(): Promise<string> {
    const { call, projectKey } = this.options
    return (await call((client) => client.runHistory(projectKey, this.runId))).text
  }

  /** What the tools of one harness do. */
  toolsFor(harness: string): ToolActions {
    const { projectKey, call, run } = this.options
    return {
      nextStep: async (signal) => toolText(await this.next(harness, signal)),
      submitPlan: async (assignmentId, plan) => {
        await this.submitPlan(harness, assignmentId, plan)
        return 'The plan is handed in. Call adlc_next_step now. Do not start before it gives you the step.'
      },
      completeStep: async (step) => {
        await this.complete(harness, step)
        return 'The result is handed in. Call adlc_next_step now.'
      },
      searchMemory: async (query, limit) => {
        this.needs(harness, 'memory')
        const found = await this.findMemory(query, limit, 'Search for something narrower, or with a lower limit.')
        return found ?? 'Nothing was found.'
      },
      addMemory: async (note) => {
        this.needs(harness, 'memory')
        await call((client) => client.addMemory(projectKey, memoryOf(note, run)))
        return 'The team will see it after it is checked, if that is needed.'
      },
      runHistory: () => {
        this.heard(harness)
        return this.history()
      },
      runTests: (input, signal) => this.tests(harness).runTests(input, signal),
      diagnoseFailure: (sessionId, signal) => this.tests(harness).diagnoseFailure(sessionId, signal),
      failureTimeline: (sessionId) => this.tests(harness).failureTimeline(sessionId),
      getEvidence: (number, sessionId) => this.tests(harness).getEvidence(number, sessionId),
      getContext: (request) => this.code(harness).getContext(request),
      findCode: (query, limit) => this.code(harness).findCode(query, limit),
      getDependencies: (path, symbol) => this.code(harness).getDependencies(path, symbol),
      checkEnvironment: () => this.surroundings(harness).checkEnvironment(),
      startServices: (signal) => this.surroundings(harness).startServices(signal),
      getServiceLogs: (name) => this.surroundings(harness).getServiceLogs(name),
    }
  }

  /**
   * Refuses a tool that the step is meant to work without. Most harnesses show the tools of every group, and in a try of
   * a benchmark the memory can hold the solution.
   */
  private needs(harness: string, group: ToolGroup): void {
    if (this.toolGroupsFor(harness).includes(group)) return
    throw new StepRefused(`This step works without ${WITHOUT[group] ?? 'this tool'}.`)
  }

  /** A harness that works with the tests is at work, also when it is long until it hands something in. */
  private tests(harness: string): DebugActions {
    this.heard(harness)
    const { debug } = this.options
    if (!debug) throw new StepRefused('Tests cannot be run in this window.')
    return debug
  }

  private code(harness: string): ContextActions {
    this.heard(harness)
    const { context } = this.options
    if (!context) throw new StepRefused('Code cannot be searched in this window.')
    this.needs(harness, 'context')
    return context
  }

  private surroundings(harness: string): EnvironmentActions {
    this.heard(harness)
    this.needs(harness, 'environment')
    return this.options.environment!
  }

  private async findMemory(query: string, limit: number, howToGetMore: string): Promise<string | null> {
    const { call, projectKey } = this.options
    const { results } = await call((client) => client.searchMemory(projectKey, query, limit))
    if (results.length === 0) return null
    const texts = results.map(({ item }) => `## ${item.title}\n\n${item.kind}, ${item.scope} memory\n\n${item.content}`)
    return limited(texts.join('\n\n'), howToGetMore)
  }

  private give(assignment: HarnessAssignment): void {
    const { harness } = assignment
    const before = this.toolGroupsFor(harness)
    const now = toolGroupsOf(assignment.toolGroups)
    this.given = assignment
    this.groups.set(harness, now)
    if (now.join() !== before.join()) this.options.onToolsChanged?.(harness)
  }

  private heard(harness: string): void {
    if (harness !== this.turn) return
    this.heardAt = Date.now()
    this.hasStopped = false
  }

  private ring(): void {
    const { bell } = this
    this.bell = new AbortController()
    bell.abort()
  }

  private async ask(harness: string) {
    if (this.endedAs) return { status: 'done' as const, runStatus: this.endedAs }
    const { call, projectKey, clientId, environment } = this.options
    const answer = await call((client) => client.nextAssignment(projectKey, this.runId, { clientId, harness }))
    // Only this computer knows whether the open folder says what the project needs.
    if (answer.status !== 'assignment' || !(await environment?.isDescribed())) return answer
    const toolGroups = [...(answer.assignment.toolGroups ?? DEFAULT_TOOL_GROUPS), 'environment']
    return { ...answer, assignment: { ...answer.assignment, toolGroups } }
  }

  /** The step with this id, when it is the one the harness has. It may be from before a restart. */
  private async assignment(harness: string, id: string): Promise<HarnessAssignment> {
    if (this.given?.id === id && this.given.harness === harness) return this.given
    const answer = await this.ask(harness)
    if (answer.status !== 'assignment' || answer.assignment.id !== id) {
      throw new StepRefused('This is not your current step. It may be handed in already. Ask for the next step.')
    }
    this.turn = harness
    this.give(answer.assignment)
    return answer.assignment
  }

  private async submit({ id }: HarnessAssignment, result: Omit<SubmitAssignmentInput, 'clientId'>): Promise<void> {
    const { call, projectKey, clientId } = this.options
    try {
      await call((client) => client.submitAssignment(projectKey, this.runId, id, { clientId, ...result }))
    } catch (error) {
      // An earlier try arrived, but its answer did not.
      if (!(error instanceof PlatformError && error.code === 'already_submitted')) throw error
    }
    if (this.given?.id === id) this.given = null
  }

  /** Gives the turn to another harness. However often it is told, the harness opens once. */
  private async passTo(harness: string): Promise<void> {
    if (this.turn === harness) return
    const isFirst = this.turn === null
    this.turn = harness
    this.given = null
    if (isFirst && this.options.isResumed) {
      this.hasStopped = true
      this.options.host.offerContinue(harness)
    } else await this.open(harness)
  }

  private async open(harness: string): Promise<void> {
    this.openedAt = Date.now()
    this.heardAt = 0
    this.hasStopped = false
    this.waits = 0
    await this.options.host.open(harness)
  }

  /** What the run waits for, and whether it is over. */
  private async look(): Promise<void> {
    if (this.endedAs || this.stop.signal.aborted) return
    const { call, projectKey, host } = this.options
    try {
      const { run } = await call((client) => client.run(projectKey, this.runId))
      if (this.stop.signal.aborted) return
      if (ENDED.has(run.status)) return this.finish(run.status)
      const pending = run.pendingApproval
      if (pending && this.isNew(`review ${pending.stepId} ${pending.kind}`)) host.offerReview(pending)
    } catch {
      // The next tick looks again.
    }
    await this.tick()
  }

  /** Notices a step that nobody asks for. */
  private async tick(): Promise<void> {
    if (this.asking > 0 || this.endedAs || this.stop.signal.aborted) return
    const { firstHarness, host } = this.options
    const harness = this.turn ?? firstHarness
    this.asking++
    let isReady = false
    try {
      const answer = await this.ask(harness)
      if (this.stop.signal.aborted) return
      if (answer.status === 'done') this.finish(answer.runStatus)
      else if (answer.status === 'wait' && answer.waitsFor) {
        isReady = (await this.options.prepareEnvironment?.()) ?? false
      } else if (answer.status === 'handoff') await this.passTo(answer.harness)
      else if (answer.status === 'assignment') {
        const { id } = answer.assignment
        if (this.turn === null) await this.passTo(harness)
        else if (id === this.given?.id) return
        else if (this.heardAt === 0) {
          if (
            this.openedAt > 0 &&
            Date.now() - this.openedAt >= this.times.contactMs &&
            this.isNew(`files ${harness}`)
          ) {
            host.offerFiles(harness)
          }
        } else if (
          (this.hasStopped || Date.now() - this.heardAt >= this.times.quietMs) &&
          this.isNew(`continue ${id}`)
        ) {
          host.offerContinue(harness)
        }
      }
    } catch {
      // The next tick asks again. The status bar shows that the platform is away.
    } finally {
      this.asking--
    }
    if (isReady) void this.refresh()
  }

  /** Whether this was not offered yet. */
  private isNew(what: string): boolean {
    if (this.offered.has(what)) return false
    this.offered.add(what)
    return true
  }

  private finish(status: RunStatus): void {
    if (this.endedAs) return
    this.endedAs = status
    clearInterval(this.timer)
    this.ring()
    this.options.host.ended(status)
    this.closeAfter(this.times.graceMs)
  }

  private closeAfter(ms: number): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      if (!this.stop.signal.aborted) this.options.host.closed()
    }, ms)
  }
}

/** What the harness says it did, together with what was seen of it and what git found. */
function workOf({ skillsUsed = [], changedFiles = [] }: CompletedStep, log: ActivityLog | undefined, found: string[]) {
  const seen = log?.current
  const skills = new Map<string, SkillUse>()
  for (const slug of skillsUsed) {
    if (SlugSchema.safeParse(slug).success) skills.set(slug, { slug, evidence: 'declared' })
  }
  for (const slug of seen?.skills ?? []) skills.set(slug, { slug, evidence: 'observed' })
  const files = new Set([
    ...(seen?.changedFiles ?? []),
    ...changedFiles.map((path) => path.replaceAll('\\', '/')),
    ...found,
  ])
  return {
    skillsUsed: [...skills.values()].slice(0, 100),
    changedFiles: [...files].filter((path) => path.length <= PATH_MAX).slice(0, CHANGED_FILES_MAX),
    ...(seen ? { toolCalls: seen.toolCalls, ...seen.usage } : {}),
  }
}

/** A note about the story of the run belongs to the story. */
const memoryOf = (note: MemoryNote, { id, storyId }: Pick<Run, 'id' | 'storyId'>): CreateMemoryInput => ({
  ...note,
  runId: id,
  ...(storyId ? { scope: 'story', storyId } : { scope: 'project' }),
})
