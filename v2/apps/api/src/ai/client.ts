// The one client of the AI provider, for chat, memory search and anything else in the API that needs a model. It works
// with any provider that speaks the OpenAI wire format (ADR 0007).
import { EMBEDDING_DIMENSIONS } from '@adlc/contracts'
import type { AiSettings } from '@adlc/core/env'
import { HttpError } from '../errors.js'
import { AddressRefused } from '../net/addresses.js'
import { AiError, badResponse, refusedCallIn, ToolCallRefused } from './errors.js'
import { chatBody, Completion, SseParser, type ChatEvent, type ChatRequest, type ToolCall, type Usage } from './wire.js'

export { AiError, ToolCallRefused, type AiErrorCode } from './errors.js'
export type { ChatEvent, ChatMessage, ChatRequest, ToolCall, ToolDefinition, Usage } from './wire.js'

/** How long the provider may stay silent. */
const TIMEOUT_MS = 60_000
const MODELS_TIMEOUT_MS = 5_000
const EMBEDDING_BATCH = 64

export interface ChatResult {
  text: string
  toolCalls: ToolCall[]
  finishReason: string | null
  usage: Usage
}

export interface AiClientOptions {
  timeoutMs?: number
  /** The name of the provider, for messages. Left out for the one of the settings. */
  name?: string
  /** How requests are sent. A stored provider is reached with `guardedFetch`. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  /** What the list of models needs besides the key, for a provider that has rules of its own. */
  models?: { query: string; headers: Record<string, string> }
}

/** A timer that aborts a request when the provider stays silent for too long. */
function watchdog(timeoutMs: number, caller: AbortSignal | undefined, name: string) {
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  const stop = () => clearTimeout(timer)
  const restart = () => {
    stop()
    timer = setTimeout(() => controller.abort(), timeoutMs)
  }
  restart()
  return {
    signal: caller ? AbortSignal.any([controller.signal, caller]) : controller.signal,
    restart,
    stop,
    /** Why a request failed. A caller who gave up gets their own reason back. */
    failure(error: unknown): unknown {
      if (caller?.aborted) return caller.reason
      if (controller.signal.aborted) return new AiError('timeout', `${name} did not answer in time.`)
      if (error instanceof AiError) return error
      if (error instanceof AddressRefused) return new AiError('unreachable', `${name} cannot be used. ${error.message}`)
      return new AiError('unreachable', `${name} is not reachable.`)
    },
  }
}

const ANY_PROVIDER = 'The AI provider'
/** Providers use different statuses for it, so their words decide. */
const OUT_OF_CREDIT = /insufficient_quota|credit balance|out of credit|billing|payment required/i

/**
 * Why a stored provider refused a request. `said` is what it wrote. It only decides which message is used, and is never
 * part of it: it could repeat the key or the prompt.
 */
function refused(status: number, said = '', name?: string): AiError {
  const reject = (message: string) => new AiError('rejected', message, status)
  if (!name) return reject(`${ANY_PROVIDER} refused the request (HTTP ${status}).`)
  if (status === 402 || (status !== 401 && OUT_OF_CREDIT.test(said))) {
    return reject(`${name} is out of credit. Ask an administrator to check the account.`)
  }
  if (status === 401 || status === 403) {
    return reject(`${name} refused the key. Ask an administrator to replace it.`)
  }
  if (status === 404) return reject(`${name} does not have this model. Pick another one.`)
  if (status === 429) return reject(`${name} gets too many requests right now. Try again in a minute.`)
  return reject(`${name} refused the request (HTTP ${status}).`)
}

export class AiClient {
  readonly chatModel: string
  /** Null when AI_EMBEDDING_MODEL is not set. */
  readonly embeddingModel: string | null
  readonly contextWindow: number | null
  private readonly base: string
  private readonly timeoutMs: number
  private readonly name: string | undefined
  private sendDimensions = true
  private wrongLength: number | null = null

  constructor(
    private readonly settings: AiSettings,
    private readonly options: AiClientOptions = {},
  ) {
    this.chatModel = settings.chatModel
    this.embeddingModel = settings.embeddingModel
    this.contextWindow = settings.contextWindow
    this.base = settings.baseUrl.replace(/\/+$/, '')
    this.timeoutMs = options.timeoutMs ?? TIMEOUT_MS
    this.name = options.name
  }

  /** False without an embedding model, and after the model gave vectors the database cannot store. */
  get embeddingsAvailable(): boolean {
    return this.embeddingModel !== null && this.wrongLength === null
  }

  /** The answer as it arrives: text first, then each tool call, then one `done`. */
  async *streamChat(request: ChatRequest): AsyncGenerator<ChatEvent, void, undefined> {
    const watch = this.watch(this.timeoutMs, request.signal)
    try {
      const body = chatBody(request.model ?? this.chatModel, request)
      const response = await this.send('/chat/completions', watch.signal, body)
      if (!response.ok) {
        const said = await response.text()
        const error = refused(response.status, said, this.name)
        const call = request.tools?.length && response.status === 400 ? refusedCallIn(said) : null
        throw call ? new ToolCallRefused(error.message, error.status, call.tool) : error
      }
      if (!response.body) throw badResponse()

      const parser = new SseParser()
      const completion = new Completion()
      const decoder = new TextDecoder()
      const textEvents = (events: string[]): ChatEvent[] =>
        events
          .map((data) => completion.add(data))
          .filter(Boolean)
          .map((text) => ({ type: 'text', text }))
      for await (const bytes of response.body) {
        const events = textEvents(parser.push(decoder.decode(bytes, { stream: true })))
        // The time the caller takes is not the provider's silence.
        watch.stop()
        yield* events
        watch.restart()
      }
      const events = textEvents([...parser.push(decoder.decode()), ...parser.end()])
      watch.stop()
      yield* events
      yield* completion.end()
    } catch (error) {
      throw watch.failure(error)
    } finally {
      watch.stop()
    }
  }

  /** The whole answer at once. */
  async chat(request: ChatRequest): Promise<ChatResult> {
    const result: ChatResult = {
      text: '',
      toolCalls: [],
      finishReason: null,
      usage: { promptTokens: 0, completionTokens: 0 },
    }
    for await (const event of this.streamChat(request)) {
      if (event.type === 'text') result.text += event.text
      else if (event.type === 'tool_call') result.toolCalls.push(event.call)
      else {
        result.finishReason = event.finishReason
        result.usage = event.usage
      }
    }
    return result
  }

  /**
   * One vector of EMBEDDING_DIMENSIONS numbers for every text, in the same order. Throws `embeddings_unavailable` when
   * there is no model for it or the model gives another length; callers then search by keyword.
   */
  async embed(texts: readonly string[], { signal }: { signal?: AbortSignal } = {}): Promise<number[][]> {
    if (!this.embeddingsAvailable) throw this.noEmbeddings()
    const vectors: number[][] = []
    for (let i = 0; i < texts.length; i += EMBEDDING_BATCH) {
      vectors.push(...(await this.embedBatch(texts.slice(i, i + EMBEDDING_BATCH), signal)))
    }
    return vectors
  }

  /** The ids of GET /models. Not every provider has it. */
  async listModels(): Promise<string[]> {
    const path = `/models${this.options.models?.query ?? ''}`
    const timeoutMs = Math.min(this.timeoutMs, MODELS_TIMEOUT_MS)
    const { status, json, raw } = await this.exchange(
      path,
      timeoutMs,
      undefined,
      undefined,
      this.options.models?.headers,
    )
    if (status !== 200) throw refused(status, raw, this.name)
    const data = (json as { data?: unknown } | null)?.data
    if (!Array.isArray(data)) throw badResponse()
    return data.flatMap((model) => {
      const id = (model as { id?: unknown } | null)?.id
      return typeof id === 'string' && id ? [id] : []
    })
  }

  private noEmbeddings(): AiError {
    const reason =
      this.wrongLength === null
        ? 'AI_EMBEDDING_MODEL is not set.'
        : `The model ${this.embeddingModel} gives vectors of length ${this.wrongLength}, not ${EMBEDDING_DIMENSIONS}.`
    return new AiError('embeddings_unavailable', `Embeddings are not available. ${reason}`)
  }

  private async embedBatch(input: string[], signal?: AbortSignal): Promise<number[][]> {
    const sent = this.sendDimensions
    const body = { model: this.embeddingModel, input, ...(sent ? { dimensions: EMBEDDING_DIMENSIONS } : {}) }
    const { status, json, raw } = await this.exchange('/embeddings', this.timeoutMs, body, signal)
    // Some servers refuse `dimensions` for a model that has only one length.
    if (status === 400 && sent && raw.includes('dimensions')) {
      this.sendDimensions = false
      return this.embedBatch(input, signal)
    }
    if (status !== 200) throw refused(status, raw, this.name)

    const data = (json as { data?: unknown } | null)?.data
    if (!Array.isArray(data) || data.length !== input.length) throw badResponse()
    const vectors: number[][] = []
    data.forEach((item: { index?: unknown; embedding?: unknown } | null, position) => {
      const vector = item?.embedding
      if (!Array.isArray(vector) || !vector.every((value) => typeof value === 'number')) throw badResponse()
      vectors[typeof item?.index === 'number' ? item.index : position] = vector
    })
    // A gap means that the provider numbered the vectors wrongly.
    if (vectors.length !== input.length || Object.keys(vectors).length !== input.length) throw badResponse()
    const wrong = vectors.find((vector) => vector.length !== EMBEDDING_DIMENSIONS)
    if (wrong) {
      this.wrongLength = wrong.length
      throw this.noEmbeddings()
    }
    return vectors
  }

  /** A request whose answer is read in one piece. */
  private async exchange(
    path: string,
    timeoutMs: number,
    body?: object,
    signal?: AbortSignal,
    headers?: Record<string, string>,
  ) {
    const watch = this.watch(timeoutMs, signal)
    try {
      const response = await this.send(path, watch.signal, body, headers)
      const raw = await response.text()
      let json: unknown
      try {
        json = JSON.parse(raw)
      } catch {
        json = undefined
      }
      return { status: response.status, json, raw }
    } catch (error) {
      throw watch.failure(error)
    } finally {
      watch.stop()
    }
  }

  private watch(timeoutMs: number, signal?: AbortSignal) {
    return watchdog(timeoutMs, signal, this.name ?? ANY_PROVIDER)
  }

  private send(
    path: string,
    signal: AbortSignal,
    body?: object,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    return (this.options.fetch ?? fetch)(`${this.base}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...headers,
        authorization: `Bearer ${this.settings.apiKey}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      // A redirect would take the key and the conversation somewhere else.
      redirect: 'error',
      signal,
    })
  }
}

/** The client, or null when AI is not configured. */
export function createAiClient(settings: AiSettings | null, options?: AiClientOptions): AiClient | null {
  return settings && new AiClient(settings, options)
}

export const notConfigured = () =>
  new HttpError(503, 'ai_not_configured', 'AI is not set up. Ask an administrator to configure a provider.')

/** For a route that cannot work without a model. */
export function requireAi(client: AiClient | null): AiClient {
  if (client) return client
  throw notConfigured()
}
