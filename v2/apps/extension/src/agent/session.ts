// A conversation with the coding agent: whether it may work here, and then the loop with the models of the platform.
// Knows nothing about VS Code.
import { actorFor, can, codeToAiOf, type AiModel, type Project } from '@adlc/contracts'
import { PlatformError, type PlatformClient } from '../platform/client.js'
import type { Connection } from '../platform/connection.js'
import { Conversation } from './conversation.js'
import { instructionsFor, type InstructionParts } from './instructions.js'
import { runAgent, type AgentEnd, type AgentEvent, type AgentLimits } from './loop.js'
import type { AgentTool, Answer, Question } from './tool.js'

export interface AgentAccess {
  connection: Pick<Connection<PlatformClient>, 'call'>
  /** Whether the person trusts the open folder. */
  isTrusted: () => boolean
}

/** Why the agent does not start. Its message is for the person. */
export class AgentRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AgentRefused'
  }
}

export interface AgentSetup extends Omit<InstructionParts, 'project' | 'tools'> {
  projectKey: string
  tools: readonly AgentTool[]
  /** An id or a name from GET /ai/models. Left out for the default one. */
  model?: string | undefined
  /** The same, for a name that somebody wrote down without knowing the platform: the default one is good enough. */
  wishedModel?: string | undefined
  /** The commands that were allowed for the session, when several conversations share them. */
  allowed?: Set<string> | undefined
}

export interface Turn {
  /** What the person says. Left out to go on after a stop, a limit or a failure. */
  say?: string
  signal: AbortSignal
  approve(question: Question, signal: AbortSignal): Promise<Answer>
  on?(event: AgentEvent): void
  limits?: Partial<AgentLimits>
}

const TRUST_FIRST = 'The coding agent works only in a folder that you trust. Trust this folder in VS Code first.'

export class AgentSession {
  private readonly conversation = new Conversation()
  private isBusy = false
  /** Commands that the person allowed for the rest of the session, each with its folder. */
  private readonly allowed: Set<string>

  private constructor(
    private readonly access: AgentAccess,
    private readonly setup: AgentSetup,
    private readonly system: string,
    readonly model: { id: string | null; contextWindow: number | null },
  ) {
    this.allowed = setup.allowed ?? new Set()
  }

  /** Checks first what the platform would refuse later, so that the person learns what to do. */
  static async start(access: AgentAccess, setup: AgentSetup): Promise<AgentSession> {
    if (!access.isTrusted()) throw new AgentRefused(TRUST_FIRST)
    const { project, model } = await access.connection.call(async (client) => {
      const [project, { models, configured, defaultModel, contextWindow }] = await Promise.all([
        projectFor(client, setup.projectKey),
        client.models(),
      ])
      if (!configured) throw new AgentRefused('No AI provider is set up. Ask an administrator of ADLC.')
      const wished = setup.wishedModel ? pick(models, setup.wishedModel) : undefined
      const found = wished ?? pick(models, setup.model ?? defaultModel)
      if (setup.model && !found) throw new AgentRefused(`ADLC does not have the model ${setup.model}.`)
      const window = found?.contextWindow ?? (found?.provider ? null : contextWindow)
      return { project, model: { id: found?.id ?? null, contextWindow: window } }
    })
    return new AgentSession(access, setup, instructionsFor({ ...setup, project }), model)
  }

  async run({ say, signal, approve, on, limits }: Turn): Promise<AgentEnd> {
    if (this.isBusy) throw new AgentRefused('The coding agent is still at work. Wait for it, or stop it.')
    if (!this.access.isTrusted()) throw new AgentRefused(TRUST_FIRST)
    const { conversation, system, setup, model } = this
    if (say) conversation.say(say)
    if (conversation.messages.length === 0) throw new AgentRefused('Say what the coding agent should do.')
    this.isBusy = true
    try {
      return await runAgent({
        conversation,
        system,
        tools: setup.tools,
        model: model.id,
        contextWindow: model.contextWindow,
        ask: (input, stop) => this.ask(input, stop),
        approve: (question, stop) => this.approve(question, stop, approve),
        signal,
        ...(on ? { on } : {}),
        ...(limits ? { limits } : {}),
      })
    } finally {
      this.isBusy = false
    }
  }

  /** Asks once for a command that the person allowed for the session. A command that differs in one letter is another one. */
  private async approve(question: Question, signal: AbortSignal, ask: Turn['approve']): Promise<Answer> {
    if (question.kind !== 'command') return ask(question, signal)
    const key = JSON.stringify([question.folder, question.command])
    if (this.allowed.has(key)) return { yes: true }
    const answer = await ask(question, signal)
    if (answer.yes && answer.always) this.allowed.add(key)
    return answer
  }

  /** The stream of one request. The connection learns when the platform no longer takes the sign-in. */
  private async *ask(...[input, signal]: Parameters<Parameters<typeof runAgent>[0]['ask']>) {
    const { connection } = this.access
    const stream = await connection.call(async (client) => client.askModel(this.setup.projectKey, input, signal))
    try {
      yield* stream
    } catch (error) {
      if (error instanceof PlatformError && error.failure === 'refused') {
        await connection.call(() => Promise.reject(error))
      }
      throw error
    }
  }
}

async function projectFor(client: PlatformClient, key: string): Promise<Project> {
  const [{ user }, { projects }] = await Promise.all([client.me(), client.projects()])
  const found = projects.find(({ project }) => project.key === key)
  if (!found) throw new AgentRefused(`There is no project ${key} for you.`)
  const { project, role } = found
  if (!can(actorFor(user, role), 'code.edit')) {
    throw new AgentRefused(`Your role in ${key} does not allow changes to the code.`)
  }
  if (!codeToAiOf(project.settings)) {
    throw new AgentRefused(
      `${key} does not allow that code goes to an AI provider. An owner can switch it on in the project settings.`,
    )
  }
  return project
}

const pick = (models: readonly AiModel[], wanted: string | null) =>
  wanted === null
    ? undefined
    : (models.find(({ id }) => id === wanted) ?? models.find(({ id }) => id.endsWith(`/${wanted}`)))
