// The coding agent of ADLC on a run. It takes its steps from the run session, works on each with the tools that the agent
// of the step lists, and hands in its last answer. So a run needs no other coding agent (ADR 0015). Knows nothing about
// VS Code.
import { ADLC_HARNESS, AGENT_TOOLS_MAX, CODE_NOT_ALLOWED, EDIT_TOOLS, type HarnessAssignment } from '@adlc/contracts'
import { z } from 'zod'
import { chosenTools, namesServers, usesServer } from '../agent/chosen.js'
import { openServers, toolsInProcess, type Connected, type OpenServers, type ServersDeps } from '../agent/mcpTools.js'
import type { AgentEnd, AgentEvent, AgentLimits } from '../agent/loop.js'
import { ownTools, type Computer, type OwnTools } from '../agent/ownTools.js'
import { AgentRefused, AgentSession, type AgentAccess } from '../agent/session.js'
import { shown, type EndedCommand } from '../agent/shell.js'
import { defineTool, type AgentTool, type Answer, type Question } from '../agent/tool.js'
import { pathInFolder, type Activity, type Usage } from '../mcp/hooks.js'
import { TEXT_MAX, TOOLS, toolServer } from '../mcp/tools.js'
import { PlatformError } from '../platform/client.js'
import { pause } from '../platform/liveEvents.js'
import { Guard, type SeenActions } from '../security/guard.js'
import { CANNOT_TOOL, ownText, type Turn } from './brief.js'
import type { WorkFolder } from './folder.js'
import { runFolder, type Materials } from './material.js'
import type { Seen } from './recorder.js'
import { explainToHarness, StepRefused, type ActivityLog, type RunSession } from './session.js'

/** What the person sees of the agent, and what it asks them. */
export interface OwnAgentUi {
  approve(question: Question, signal: AbortSignal): Promise<Answer>
  /** Shows that it works until the work is done. The signal is the person who stops it. */
  atWork<T>(title: string, work: (signal: AbortSignal) => Promise<T>): Promise<T>
  /** What it says and does, for those who want to follow it. */
  log(text: string): void
}

export interface OwnAgentDeps {
  session: Pick<
    RunSession,
    'runId' | 'rules' | 'next' | 'submitPlan' | 'complete' | 'toolsFor' | 'toolGroupsFor' | 'harnessStopped'
  >
  access: AgentAccess
  servers: Pick<ServersDeps, 'call' | 'local'>
  computer: Computer
  materials: Pick<Materials, 'agentOf' | 'skillOf'>
  folder: Pick<WorkFolder, 'read' | 'write'>
  projectKey: string
  /** The story or the workflow. */
  name: string
  version: string
  /** Where the folder is in its repository, such as `web/`. Rules name their files from there. */
  prefix: () => string
  record(seen: Seen): void
  ui: OwnAgentUi
  /** Something that the person should know. */
  inform(message: string): void
  /** It stopped in the middle of a step, and goes on when somebody starts it again. */
  onStopped(why: string): void
  limits?: Partial<AgentLimits>
  /** How long it waits for a platform that is away. */
  retryMs?: number
}

const RETRY_MS = 2_000
/** So often, and so many times as long, before the person is asked what to do. */
const RETRIES = [1, 5, 15]
/** Asking again does not help with these. */
const LASTING = new Set(['too_long', 'refused', CODE_NOT_ALLOWED, 'forbidden', 'not_found'])
const CHANGED_MAX = 2_000
const PATH_MAX = 1_000
const MODEL_MAX = 120

/** What was counted so far. It is in a file of the run, so that closing VS Code does not lose it. */
const StateSchema = z.object({
  stepId: z.string(),
  toolCalls: z.int().nonnegative(),
  changedFiles: z.array(z.string()),
  assignmentId: z.string(),
  model: z.string().nullable(),
  tokensIn: z.int().nonnegative(),
  tokensOut: z.int().nonnegative(),
  /** Whether the provider counted every request. */
  isCounted: z.boolean(),
})
type State = z.infer<typeof StateSchema>

/** The step that it works on. */
interface Work {
  assignment: HarnessAssignment
  agent: AgentSession
  /** What it is told first. Null once it knows. */
  brief: string | null
  /** Why it says that the step cannot be done. */
  cannot: string | null
  /** How often it asked the model. */
  turns: number
  /** What it hands in, once it is done. */
  answer: string | null
  close(): Promise<void>
}

/** Why the work on a step stopped before its end. Null when the next one can come. */
type Stopped = string | null

export class OwnAgent implements ActivityLog {
  private readonly stop = new AbortController()
  private readonly guard: Guard
  /** The commands that the person allowed for this run. */
  private readonly allowed = new Set<string>()
  private readonly skills = new Set<string>()
  private running: Promise<void> | null = null
  private own: Promise<OwnTools> | null = null
  /** By the agent and its tools. */
  private readonly servers = new Map<string, Promise<OpenServers>>()
  private work: Work | null = null
  private state: State | null = null
  /** The end of the command that the tool at work ran. */
  private ended: EndedCommand | null = null
  private readonly told = new Set<string>()

  constructor(private readonly deps: OwnAgentDeps) {
    this.guard = new Guard(() => deps.session.rules)
  }

  /** Starts to work, or goes on. It returns at once. */
  start(): void {
    if (this.running || this.stop.signal.aborted) return
    this.running = this.run()
      .catch(() => this.deps.onStopped(`ADLC stopped in ${this.deps.name}, because something went wrong.`))
      .finally(() => (this.running = null))
  }

  async dispose(): Promise<void> {
    this.stop.abort()
    await this.running
    await this.work?.close()
    const opened = await Promise.allSettled(this.servers.values())
    await Promise.all(opened.map((one) => (one.status === 'fulfilled' ? one.value.close() : undefined)))
  }

  get current(): Activity {
    const { toolCalls = 0, changedFiles = [] } = this.state ?? {}
    const usage = this.usage()
    return { toolCalls, changedFiles: [...changedFiles], skills: [...this.skills], ...(usage ? { usage } : {}) }
  }

  get seenActions(): SeenActions {
    return { actions: [...this.guard.actions], commandsSeen: true }
  }

  reset(): void {
    this.state = null
    this.skills.clear()
    this.guard.reset()
  }

  /** Works until the turn is over, or until it needs the person. */
  private async run(): Promise<void> {
    const { session } = this.deps
    const { signal } = this.stop
    while (!signal.aborted) {
      let turn: Turn
      try {
        turn = await session.next(ADLC_HARNESS, signal)
      } catch {
        // The platform is away. The status bar says so.
        await this.pause(1)
        continue
      }
      if (turn.kind === 'handoff' || turn.kind === 'done') return
      // Waiting costs nothing here, so it waits for as long as a person needs.
      if (turn.kind === 'wait') continue
      const why = await this.step(turn)
      if (signal.aborted) return
      if (why !== null) {
        session.harnessStopped(ADLC_HARNESS)
        this.deps.onStopped(why)
        return
      }
    }
  }

  private async step(turn: Extract<Turn, { kind: 'step' }>): Promise<Stopped> {
    const { ui, name } = this.deps
    const title = `ADLC ${turn.assignment.phase === 'plan' ? 'plans' : 'works on'} a step of ${name}`
    try {
      return await ui.atWork(title, async (person) => {
        const signal = AbortSignal.any([person, this.stop.signal])
        const work = await this.workOn(turn, signal)
        const stopped = work.answer === null && work.cannot === null ? await this.think(work, signal) : null
        return stopped ?? (await this.handIn(work))
      })
    } catch (error) {
      if (this.stop.signal.aborted) return null
      if (error instanceof PlatformError && error.failure === 'unreachable') {
        // The step is given once more.
        await this.pause(1)
        return null
      }
      const isKnown = error instanceof AgentRefused || error instanceof PlatformError
      return `ADLC stopped in ${name}. ${isKnown ? error.message : 'Something went wrong in VS Code.'}`
    }
  }

  /** Lets the agent work until it has an answer. */
  private async think(work: Work, signal: AbortSignal): Promise<Stopped> {
    const { ui, name, limits } = this.deps
    const { maxTurns } = work.assignment
    let say = work.brief
    for (let tries = 0; ;) {
      const steps = maxTurns === undefined ? undefined : maxTurns - work.turns
      const tooLong = `It did not finish within ${maxTurns} requests to the model, the limit of this step.`
      if (steps !== undefined && steps <= 0) {
        work.cannot = tooLong
        return null
      }
      const end: AgentEnd = await work.agent.run({
        ...(say === null ? {} : { say }),
        signal,
        approve: (question, stop) => ui.approve(question, stop),
        on: (event) => this.heard(event),
        limits: { ...limits, ...(steps === undefined ? {} : { steps }) },
      })
      say = work.brief = null
      if (work.cannot !== null) return null
      if (end.status === 'done') {
        work.answer = end.text.trim().slice(0, TEXT_MAX)
        return null
      }
      if (end.status === 'stopped') return `You stopped ADLC in ${name}. The step is not done.`
      if (end.status === 'limit') {
        if (end.limit === 'steps' && steps !== undefined) {
          work.cannot = tooLong
          return null
        }
        if (end.limit === 'answer' && tries++ < RETRIES.length) {
          say = 'Your answer was too long and was cut off. Give all of it once more, in fewer words.'
          continue
        }
        return `ADLC worked for long on a step of ${name} and is not done. It can go on.`
      }
      const wait = LASTING.has(end.code ?? '') ? undefined : RETRIES[tries++]
      if (wait === undefined) return `ADLC stopped in ${name}. ${end.message}`
      await this.pause(wait, signal)
    }
  }

  private async handIn(work: Work): Promise<Stopped> {
    const { session } = this.deps
    const { assignment, answer, cannot } = work
    const { id: assignmentId } = assignment
    while (!this.stop.signal.aborted) {
      try {
        if (cannot !== null) await session.complete(ADLC_HARNESS, { assignmentId, error: cannot })
        else if (assignment.phase === 'plan') await session.submitPlan(ADLC_HARNESS, assignmentId, answer!)
        else await session.complete(ADLC_HARNESS, { assignmentId, summary: answer! })
        break
      } catch (error) {
        // It ended without this answer. What comes next says the platform.
        if (error instanceof StepRefused) break
        if (!(error instanceof PlatformError) || error.failure !== 'unreachable') throw error
        await this.pause(1)
      }
    }
    return null
  }

  /** The step with an agent for it. The same one goes on when the step was not done. */
  private async workOn(turn: Extract<Turn, { kind: 'step' }>, signal: AbortSignal): Promise<Work> {
    const { assignment } = turn
    if (this.work?.assignment.id === assignment.id) return this.work
    await this.work?.close()
    this.work = null
    const isAgain = await this.takeUp(assignment)
    const { access, materials, projectKey, session, version } = this.deps
    const [agent, ...skills] = await Promise.all([
      materials.agentOf(assignment.agentSlug),
      ...assignment.skills.map((slug) => materials.skillOf(slug)),
    ])
    // Without an agent nobody said what it may do.
    const all = agent?.tools ?? []
    // The workflow can leave out some of them, and cannot add any.
    const { tools: wanted, model } = assignment
    const listed = wanted ? all.filter((tool) => wanted.includes(tool)) : all
    const [own, servers] = await Promise.all([this.ownTools(), this.serversFor(assignment.agentSlug, listed, signal)])
    const groups = session.toolGroupsFor(ADLC_HARNESS)
    const ofRun: Connected = await toolsInProcess(
      toolServer(session.toolsFor(ADLC_HARNESS), version, explainToHarness, groups),
      // It gets its step without asking, and its last answer is handed in.
      [TOOLS.nextStep, TOOLS.submitPlan, TOOLS.completeStep],
    )
    try {
      const { tools, unknown } = chosenTools(listed, [...own.tools, ...ofRun.tools], servers.tools)
      // While it plans, nothing changes: a person may have to approve the plan first.
      const usable = assignment.phase === 'plan' ? tools.filter(({ changes }) => !changes) : tools
      this.tellAbout(assignment.agentSlug, agent !== null, all, unknown, servers.problems)
      const given = [...usable.slice(0, AGENT_TOOLS_MAX - 1), this.cannotTool()]
      const known = skills.filter((skill) => skill !== null)
      const started = await AgentSession.start(access, {
        projectKey,
        tools: given,
        allowed: this.allowed,
        servers: servers.names,
        skills: known.map((skill) => ({ name: skill.name, content: skill.instructions })),
        ...(agent ? { agent: { name: agent.name, instructions: agent.instructions } } : {}),
        // That of the workflow is not only a wish.
        ...(model ? { model } : agent?.model ? { wishedModel: agent.model } : {}),
      })
      // It has all of them in front of it.
      for (const { slug } of known) this.skills.add(slug)
      const brief = ownText(turn, isAgain)
      this.work = {
        assignment,
        agent: started,
        brief,
        cannot: null,
        turns: 0,
        answer: null,
        close: () => ofRun.close(),
      }
      return this.work
    } catch (error) {
      await ofRun.close()
      throw error
    }
  }

  private ownTools(): Promise<OwnTools> {
    const { computer, prefix } = this.deps
    return (this.own ??= ownTools(computer, {
      refusal: (wanted) => this.guard.refusal('path' in wanted ? { path: `${prefix()}${wanted.path}` } : wanted),
      ran: (command) => this.guard.ran(command),
      ended: (ended) => (this.ended = ended),
    }))
  }

  private serversFor(slug: string, listed: readonly string[], signal: AbortSignal): Promise<OpenServers> {
    const key = JSON.stringify([slug, listed])
    const known = this.servers.get(key)
    if (known) return known
    const { servers, projectKey } = this.deps
    const nothing = { tools: [], names: [], problems: [], close: async () => {} }
    if (!namesServers(listed)) return Promise.resolve(nothing)
    const clean = async (text: string) => shown((await this.ownTools()).shell, text)
    const opening = openServers({ ...servers, projectKey, clean }, ({ name }) => usesServer(listed, name), signal)
    this.servers.set(key, opening)
    opening.catch(() => this.servers.delete(key))
    return opening
  }

  private cannotTool(): AgentTool {
    return defineTool({
      name: CANNOT_TOOL,
      description: 'Says that this step cannot be done, and ends it as failed. Use it only when there is no way.',
      input: z.strictObject({ reason: z.string().trim().min(1).max(2_000) }),
      changes: false,
      prepare: async ({ reason }) => ({
        label: 'Say that the step cannot be done',
        run: async () => {
          if (this.work) this.work.cannot = reason
          return 'The person will see the reason. Change nothing more, and end with one sentence.'
        },
      }),
    })
  }

  /** Once for each agent: it stays the same for the whole run. */
  private tellAbout(slug: string, isKnown: boolean, listed: readonly string[], unknown: string[], problems: string[]) {
    if (this.told.has(slug)) return
    this.told.add(slug)
    const { inform } = this.deps
    if (!isKnown) inform(`ADLC does not have the agent ${slug} any more, so it works without tools.`)
    else if (listed.length === 0) inform(`The agent ${slug} lists no tools, so it can only answer.`)
    if (unknown.length > 0) inform(`The agent ${slug} lists tools that are not here: ${unknown.join(', ')}.`)
    for (const problem of problems) inform(problem)
  }

  private heard(event: AgentEvent): void {
    const { ui, record } = this.deps
    const { state } = this
    const about = this.work ? { stepId: this.work.assignment.stepId } : {}
    if (event.type === 'text') return ui.log(event.text)
    if (event.type === 'call') return ui.log(`\n> ${event.label}\n`)
    if (!state) return
    if (event.type === 'request') {
      const { model, usage, ms } = event
      if (this.work) this.work.turns++
      const tokens = usage && { tokensIn: usage.promptTokens, tokensOut: usage.completionTokens }
      record({ type: 'usage', ...about, model: model.slice(0, 300) || 'unknown', ...tokens, durationMs: ms })
      state.model = model.slice(0, MODEL_MAX) || null
      state.tokensIn += tokens?.tokensIn ?? 0
      state.tokensOut += tokens?.tokensOut ?? 0
      state.isCounted &&= tokens !== null
    } else {
      this.used(event, state)
      if (!event.ok) ui.log(`  ${event.content.split('\n')[0]}\n`)
    }
    void this.save()
  }

  private used({ tool, ok, ms, input }: Extract<AgentEvent, { type: 'result' }>, state: State): void {
    const { ended } = this
    this.ended = null
    const given = [input.path, input.to].find((value) => typeof value === 'string')
    const inside = given === undefined ? null : pathInFolder(this.deps.computer.root, given)
    const path = inside !== null && inside.length <= PATH_MAX ? inside : null
    // As with the other coding agents, the tools of the run itself are in the recording but not in the count.
    if (!tool.startsWith('adlc_')) state.toolCalls++
    if (ok && path && (EDIT_TOOLS as readonly string[]).includes(tool) && !state.changedFiles.includes(path)) {
      if (state.changedFiles.length < CHANGED_MAX) state.changedFiles.push(path)
    }
    const about = { ...(this.work ? { stepId: this.work.assignment.stepId } : {}), tool, durationMs: ms }
    if (ended) {
      const { command, exitCode, output } = ended
      const content = output.trim() ? { content: output } : {}
      this.deps.record({ type: 'command.finished', ...about, command, exitCode, ...content })
    } else this.deps.record({ type: ok ? 'tool.called' : 'tool.failed', ...about, ...(path ? { path } : {}) })
  }

  private usage(): Usage | null {
    const { model = null, tokensIn = 0, tokensOut = 0, isCounted = false } = this.state ?? {}
    return model === null ? null : { model, ...(isCounted ? { tokensIn, tokensOut } : {}) }
  }

  private get stateFile(): string {
    return `${runFolder(this.deps.session.runId)}/agent.json`
  }

  /** What was counted before for this step. True when it was begun before VS Code closed. */
  private async takeUp({ id, stepId }: HarnessAssignment): Promise<boolean> {
    const before = this.state ?? (await this.load())
    const isSameStep = before?.stepId === stepId
    const isAgain = isSameStep && before.assignmentId === id
    this.state = {
      ...{ model: null, tokensIn: 0, tokensOut: 0, isCounted: true },
      ...(isAgain ? before : {}),
      stepId,
      assignmentId: id,
      toolCalls: isSameStep ? before.toolCalls : 0,
      changedFiles: isSameStep ? before.changedFiles : [],
    }
    await this.save()
    return isAgain && this.state.model !== null
  }

  private async load(): Promise<State | null> {
    try {
      const text = await this.deps.folder.read(this.stateFile)
      return StateSchema.safeParse(JSON.parse(text ?? 'null')).data ?? null
    } catch {
      return null
    }
  }

  /** Without the file only a restart would lose the numbers. */
  private async save(): Promise<void> {
    await this.deps.folder.write(this.stateFile, JSON.stringify(this.state)).catch(() => {})
  }

  private pause(times: number, signal = this.stop.signal): Promise<void> {
    return pause(times * (this.deps.retryMs ?? RETRY_MS), AbortSignal.any([signal, this.stop.signal]))
  }
}
