// The loop of the coding agent: ask the model, run the tools it asks for, give back the results, until it is done or has
// to stop. Knows nothing about VS Code. However it ends, the conversation can go on from there.
import {
  cutMiddle,
  TOOL_CALL_REFUSED,
  type AgentModelEvent,
  type AgentToolCall,
  type AgentUsage,
  type AskAgentModelInput,
} from '@adlc/contracts'
import { PlatformError } from '../platform/client.js'
import type { Conversation } from './conversation.js'
import { definitionOf, ToolError, type AgentTool, type Answer, type PreparedCall, type Question } from './tool.js'

export interface AgentLimits {
  /** Requests to the model. */
  steps: number
  /** Tokens in and out, of all requests together. */
  tokens: number
}
export const DEFAULT_LIMITS: AgentLimits = { steps: 60, tokens: 3_000_000 }

export type AgentEnd =
  | { status: 'done'; text: string }
  /** By the person. */
  | { status: 'stopped' }
  | { status: 'limit'; limit: 'steps' | 'tokens' | 'answer' }
  | { status: 'failed'; message: string; code?: string }

/** What happens meanwhile, for the chat and the recording. */
export type AgentEvent =
  | { type: 'text'; text: string }
  /** What one request took. The usage is null when the provider does not say, and not zero. */
  | { type: 'request'; model: string; usage: AgentUsage | null; ms: number }
  | { type: 'call'; id: string; tool: string; label: string }
  | {
      type: 'result'
      id: string
      tool: string
      label: string
      ok: boolean
      content: string
      ms: number
      /** What the model gave it. Empty when that was no JSON object. */
      input: Record<string, unknown>
    }

export interface AgentWork {
  conversation: Conversation
  /** The instructions for the model. */
  system: string
  tools: readonly AgentTool[]
  /** An id of GET /ai/models. Null for the default one. */
  model: string | null
  /** How many tokens it takes. Null when nobody knows. */
  contextWindow: number | null
  ask(input: AskAgentModelInput, signal: AbortSignal): AsyncIterable<AgentModelEvent>
  approve(question: Question, signal: AbortSignal): Promise<Answer>
  on?(event: AgentEvent): void
  limits?: Partial<AgentLimits>
  signal: AbortSignal
}

/** For a model that nobody knows more about. */
const UNKNOWN_WINDOW = 100_000
/** More would fit into some models, but all of it is paid for again at each step. */
const LARGEST_WINDOW = 200_000
/** A token is about four characters. Less is assumed, because code and JSON need more tokens. */
const CHARS_PER_TOKEN = 3
/** The rest is for the answer. */
const SHARE_FOR_INPUT = 0.75
/** What one call may give back. */
export const RESULT_MAX = 50_000
/** How long a tool has to stop. */
const GRACE_MS = 5_000

const STOPPED = 'The person stopped this call. It may have been done in part.'
const NOT_RUN = 'The person stopped the work before this call. It did not run.'
const NO =
  'The person said no to this call, so it did not run. Do not try the same again. Go on without it, or say what you need.'

const correction = (tool: string | undefined) =>
  `\n\n## Your last call was refused\n\nYour last call${tool ? ` of ${tool}` : ''} did not run: it named a tool that you were not given, or its arguments did not fit. Call only the tools you have, with arguments that follow their schema, or answer without one.`

/** Settles with the work, or a moment after the signal when the work does not stop. */
function untilStopped<T>(work: Promise<T>, signal: AbortSignal, graceMs: number): Promise<T | 'stopped'> {
  return new Promise((resolve, reject) => {
    let timer: NodeJS.Timeout | undefined
    const stop = () => (timer = setTimeout(() => resolve('stopped'), graceMs))
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
    work.then(resolve, reject).finally(() => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
    })
  })
}

interface Answered {
  text: string
  calls: AgentToolCall[]
  cut: boolean
}
interface Refused {
  error: string
  message: string
  tool?: string | undefined
}

export async function runAgent(work: AgentWork): Promise<AgentEnd> {
  return new Loop(work).run()
}

class Loop {
  private readonly limits: AgentLimits
  private readonly byName: Map<string, AgentTool>
  private readonly definitions: AskAgentModelInput['tools']
  /** The characters that the conversation may take. */
  private readonly room: number
  private tokens = 0
  private correction = ''

  constructor(private readonly work: AgentWork) {
    this.limits = { ...DEFAULT_LIMITS, ...work.limits }
    this.byName = new Map(work.tools.map((tool) => [tool.name, tool]))
    this.definitions = work.tools.map(definitionOf)
    const window = Math.min(work.contextWindow ?? UNKNOWN_WINDOW, LARGEST_WINDOW)
    const others = work.system.length + JSON.stringify(this.definitions).length
    this.room = window * CHARS_PER_TOKEN * SHARE_FOR_INPUT - others
  }

  async run(): Promise<AgentEnd> {
    const { conversation, signal } = this.work
    for (let step = 0; step < this.limits.steps; step++) {
      if (signal.aborted) return { status: 'stopped' }
      if (this.tokens >= this.limits.tokens) return { status: 'limit', limit: 'tokens' }
      if (!conversation.fit(this.room)) {
        return { status: 'failed', code: 'too_long', message: 'The conversation is too long for this model.' }
      }
      const answer = await this.ask()
      if (signal.aborted) return { status: 'stopped' }
      if ('error' in answer) {
        if (answer.error === TOOL_CALL_REFUSED && !this.correction) {
          this.correction = correction(answer.tool)
          this.work.on?.({ type: 'text', text: '\n\n' })
          continue
        }
        return { status: 'failed', code: answer.error, message: answer.message }
      }
      this.correction = ''
      const { text, calls, cut } = answer
      if (calls.length > 0) {
        conversation.answer(text, ...(await this.runAll(calls)))
        continue
      }
      // An empty answer is not kept: providers refuse it in the next request.
      if (text.trim()) conversation.answer(text)
      if (cut) return { status: 'limit', limit: 'answer' }
      if (!text.trim()) return { status: 'failed', code: 'no_answer', message: 'The model gave an empty answer.' }
      return { status: 'done', text }
    }
    return signal.aborted ? { status: 'stopped' } : { status: 'limit', limit: 'steps' }
  }

  private async ask(): Promise<Answered | Refused> {
    const { conversation, system, model, signal, ask, on } = this.work
    const input = {
      model,
      system: system + this.correction,
      messages: [...conversation.messages],
      tools: this.definitions,
    }
    const started = performance.now()
    let text = ''
    const calls: AgentToolCall[] = []
    try {
      for await (const event of ask(input, signal)) {
        if (event.type === 'error') return event
        if (event.type === 'tool_call') calls.push(event.call)
        else if (event.type === 'text') {
          text += event.text
          on?.(event)
        } else {
          const { usage, cut } = event
          on?.({ type: 'request', model: event.model, usage, ms: Math.round(performance.now() - started) })
          this.tokens += usage ? usage.promptTokens + usage.completionTokens : this.guess(input, text, calls)
          return { text, calls, cut }
        }
      }
      return { error: 'connection_lost', message: 'The connection was lost in the middle of the answer.' }
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error
      return { error: error.code ?? error.failure, message: error.message }
    }
  }

  /** So that the limit also works with a provider that does not count. It is never shown as a number of the provider. */
  private guess(...parts: unknown[]): number {
    return Math.ceil(JSON.stringify(parts).length / CHARS_PER_TOKEN)
  }

  /** Runs the calls of one answer, one after the other: a later one can build on an earlier one. */
  private async runAll(asked: AgentToolCall[]): Promise<[calls: AgentToolCall[], results: string[]]> {
    const { conversation, signal } = this.work
    const taken = new Set(
      conversation.messages.flatMap((message) => (message.role === 'tool' ? [message.toolCallId] : [])),
    )
    const calls: AgentToolCall[] = []
    const results: string[] = []
    for (const call of asked) {
      // Some providers use the same ids in every answer. An id has to join one call with one result.
      const id = taken.has(call.id) ? `call_${crypto.randomUUID()}` : call.id
      taken.add(id)
      const input = parseObject(call.arguments)
      // Providers refuse a conversation with arguments that are no JSON.
      calls.push({ ...call, id, arguments: input ? call.arguments : '{}' })
      results.push(signal.aborted ? NOT_RUN : await this.runOne({ ...call, id }, input))
    }
    return [calls, results]
  }

  private async runOne({ id, name }: AgentToolCall, input: object | null): Promise<string> {
    const { on } = this.work
    const started = performance.now()
    let label = name
    const end = (ok: boolean, text: string) => {
      const content = cutMiddle(text || '(Nothing to show.)', RESULT_MAX).text
      const ms = Math.round(performance.now() - started)
      on?.({ type: 'result', id, tool: name, label, ok, content, ms, input: { ...input } })
      return content
    }
    const tell = (text: string) => {
      label = text
      on?.({ type: 'call', id, tool: name, label })
    }
    const tool = this.byName.get(name)
    if (!tool) {
      tell(name)
      return end(false, `There is no tool ${name}. Use only the tools you have.`)
    }
    try {
      const prepared = await this.prepare(tool, input)
      if (prepared === 'stopped') return end(false, NOT_RUN)
      tell(prepared.label)
      const refused = await this.refusal(tool, prepared)
      if (refused) return end(false, refused)
      const { signal } = this.work
      const result = await untilStopped(prepared.run(signal), signal, GRACE_MS)
      return result === 'stopped' ? end(false, STOPPED) : end(true, result)
    } catch (error) {
      if (this.work.signal.aborted) return end(false, STOPPED)
      if (label === name) tell(name)
      return end(false, error instanceof ToolError ? error.message : failureOf(error))
    }
  }

  private async prepare(tool: AgentTool, input: object | null): Promise<PreparedCall | 'stopped'> {
    if (!input)
      throw new ToolError('The arguments were not a JSON object, so nothing ran. Long ones may have been cut off.')
    const checked = tool.input.safeParse(input)
    if (!checked.success) {
      const problems = checked.error.issues.map(({ path, message }) => `- ${path.join('.') || 'arguments'}: ${message}`)
      throw new ToolError(`The arguments do not fit, so nothing ran:\n${problems.join('\n')}`)
    }
    const { signal } = this.work
    return untilStopped(tool.prepare(checked.data, signal), signal, 0)
  }

  /** What the model is told when the call may not run. Null when it may. */
  private async refusal(tool: AgentTool, { question, isReading }: PreparedCall): Promise<string | null> {
    if (!question) {
      if (tool.changes && !isReading) throw new ToolError('This tool did not ask the person, so it did not run.')
      return null
    }
    const { approve, signal } = this.work
    const answer = await untilStopped(approve(question, signal), signal, 0)
    if (answer === 'stopped' || signal.aborted) return NOT_RUN
    if (answer.yes) return null
    return answer.reason ? `${NO}\nTheir reason: ${answer.reason}` : NO
  }
}

function parseObject(json: string): object | null {
  try {
    // Some models send nothing for a tool without arguments.
    const value: unknown = JSON.parse(json || '{}')
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

/** Messages of unexpected errors can hold anything, so only their kind is told. */
function failureOf(error: unknown): string {
  const code = error instanceof Error && 'code' in error ? ` (${String(error.code)})` : ''
  return `The tool failed${code}. Look at the situation again before you try another way.`
}
