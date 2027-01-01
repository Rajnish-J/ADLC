// The OpenAI Chat Completions wire format, and the only place that deals with how providers differ (ADR 0007).
// services/orchestrator/app/ai/wire.py follows the same rules; tests/ai-cases.json is run against both.
import { randomUUID } from 'node:crypto'
import { AiError, badResponse, refusedCallIn, ToolCallRefused } from './errors.js'

export interface ToolCall {
  id: string
  name: string
  /** The JSON text the model wrote. It is not checked here: check it against the tool's schema before use. */
  arguments: string
}

export type ChatMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: readonly ToolCall[] }
  | { role: 'tool'; content: string; toolCallId: string }

export interface ToolDefinition {
  name: string
  description: string
  /** A JSON Schema of the arguments. */
  parameters: Record<string, unknown>
}

export interface ChatRequest {
  /** The instructions for the model. There is at most one system message, and it comes first. */
  system?: string
  messages: readonly ChatMessage[]
  tools?: readonly ToolDefinition[]
  /** Another model than AI_CHAT_MODEL, as the person picked it. */
  model?: string
  signal?: AbortSignal
}

/** Zero where the provider does not say. */
export interface Usage {
  promptTokens: number
  completionTokens: number
}

export type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; call: ToolCall }
  | { type: 'done'; finishReason: string | null; usage: Usage }

function wireMessage(message: ChatMessage): object {
  if (message.role === 'tool') {
    return { role: 'tool', content: message.content, tool_call_id: message.toolCallId }
  }
  const { role, content } = message
  if (role === 'user' || !message.toolCalls?.length) return { role, content }
  const toolCalls = message.toolCalls.map(({ id, name, arguments: args }) => ({
    id,
    type: 'function',
    function: { name, arguments: args },
  }))
  return { role, content, tool_calls: toolCalls }
}

/**
 * The body of POST /chat/completions. It holds only what every provider accepts: no temperature, strict,
 * response_format, n, seed or message names, and no tool_choice other than auto.
 */
export function chatBody(model: string, { system, messages, tools }: ChatRequest): object {
  return {
    model,
    messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages.map(wireMessage)],
    ...(tools?.length
      ? { tools: tools.map((tool) => ({ type: 'function', function: tool })), tool_choice: 'auto' }
      : {}),
    stream: true,
    stream_options: { include_usage: true },
  }
}

/** Server-sent events, which arrive cut at any point. Gives the data of every complete event. */
export class SseParser {
  private rest = ''
  private data: string[] = []

  push(text: string): string[] {
    const lines = (this.rest + text).split('\n')
    this.rest = lines.pop()!
    return lines.flatMap((line) => this.line(line))
  }

  /** What is left when the stream ends without an empty line. */
  end(): string[] {
    const events = this.rest ? this.line(this.rest) : []
    this.rest = ''
    return [...events, ...this.line('')]
  }

  private line(raw: string): string[] {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (line === '') {
      if (this.data.length === 0) return []
      const event = this.data.join('\n')
      this.data = []
      return [event]
    }
    // Comments, such as keep-alives, and other fields are of no interest.
    if (line.startsWith('data:')) this.data.push(line.slice(line.startsWith('data: ') ? 6 : 5))
    return []
  }
}

interface Chunk {
  error?: unknown
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } | null
  choices?: {
    delta?: {
      content?: unknown
      tool_calls?: { index?: unknown; id?: unknown; function?: { name?: unknown; arguments?: unknown } }[] | null
    }
    finish_reason?: unknown
  }[]
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const count = (value: unknown): number => (typeof value === 'number' && value > 0 ? value : 0)

function parseChunk(data: string): Chunk {
  let value: unknown
  try {
    value = JSON.parse(data)
  } catch {
    throw badResponse()
  }
  if (typeof value !== 'object' || value === null) throw badResponse()
  return value
}

/** Puts one streamed answer back together. */
export class Completion {
  private readonly calls = new Map<number, ToolCall>()
  private lastIndex = -1
  private finishReason: string | null = null
  private usage: Usage = { promptTokens: 0, completionTokens: 0 }
  /** Set by `data: [DONE]`. */
  private done = false

  /** Takes the data of one event and gives the text it adds. */
  add(data: string): string {
    if (data === '[DONE]') {
      this.done = true
      return ''
    }
    const chunk = parseChunk(data)
    if (chunk.error) {
      const message = 'The AI provider stopped the answer with an error.'
      const call = refusedCallIn(JSON.stringify(chunk.error))
      throw call ? new ToolCallRefused(message, undefined, call.tool) : new AiError('rejected', message)
    }
    // Some providers send usage in a chunk of its own, others on the last chunk with text.
    if (chunk.usage) {
      this.usage = {
        promptTokens: count(chunk.usage.prompt_tokens),
        completionTokens: count(chunk.usage.completion_tokens),
      }
    }
    const choice = chunk.choices?.[0]
    if (!choice) return ''
    if (typeof choice.finish_reason === 'string') this.finishReason = choice.finish_reason
    for (const delta of choice.delta?.tool_calls ?? []) {
      // A call arrives in pieces, joined by index. Without one, a new id starts a new call.
      const index =
        typeof delta.index === 'number'
          ? delta.index
          : text(delta.id) && text(delta.id) !== this.calls.get(this.lastIndex)?.id
            ? this.lastIndex + 1
            : Math.max(this.lastIndex, 0)
      this.lastIndex = index
      const call = this.calls.get(index) ?? { id: '', name: '', arguments: '' }
      call.id ||= text(delta.id)
      call.name ||= text(delta.function?.name)
      call.arguments += text(delta.function?.arguments)
      this.calls.set(index, call)
    }
    return text(choice.delta?.content)
  }

  /** The tool calls and the end of the answer. An answer that was cut off is an error. */
  end(): ChatEvent[] {
    if (!this.done && this.finishReason === null) throw badResponse()
    const calls = [...this.calls.entries()].sort(([a], [b]) => a - b)
    const events: ChatEvent[] = calls.map(([, call]) => {
      if (!call.name) throw badResponse()
      // The id links the result of a tool to its call, so every call needs one.
      return { type: 'tool_call', call: { ...call, id: call.id || `call_${randomUUID()}` } }
    })
    return [...events, { type: 'done', finishReason: this.finishReason, usage: this.usage }]
  }
}
