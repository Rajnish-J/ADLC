import { readFileSync } from 'node:fs'
import { EMBEDDING_DIMENSIONS } from '@adlc/contracts'
import type { AiSettings } from '@adlc/core/env'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  AiError,
  createAiClient,
  requireAi,
  ToolCallRefused,
  type AiClientOptions,
  type ChatRequest,
} from './client.js'
import { sendJson, sendStream, startFakeProvider, type FakeHandler } from './fakeProvider.js'

interface Cases {
  requests: { name: string; input: ChatRequest; body: object }[]
  streams: {
    name: string
    chunks: string[]
    error?: string
    expect?: { text: string; toolCalls: { id: string | null }[]; finishReason: string; usage: object }
  }[]
}

const cases = JSON.parse(
  readFileSync(new URL('../../../../tests/ai-stream-cases.json', import.meta.url), 'utf8'),
) as Cases

let provider: Awaited<ReturnType<typeof startFakeProvider>>

beforeAll(async () => {
  provider = await startFakeProvider()
})
afterAll(() => provider.close())
beforeEach(() => {
  provider.requests.length = 0
})

const settings = (overrides: Partial<AiSettings> = {}): AiSettings => ({
  baseUrl: provider.url,
  apiKey: 'secret-key',
  chatModel: 'chat-model',
  embeddingModel: 'embedding-model',
  contextWindow: null,
  ...overrides,
})
const client = (overrides?: Partial<AiSettings>, options?: AiClientOptions) =>
  createAiClient(settings(overrides), options)!

const hi: ChatRequest = { messages: [{ role: 'user', content: 'Hi' }] }
const okStream: FakeHandler = (_request, response) => sendStream(response, cases.streams[0]!.chunks)

const vector = (length = EMBEDDING_DIMENSIONS, value = 0) => Array.from({ length }, () => value)
/** Answers every text with a vector whose first number is the text, in reverse order. */
const embeddings =
  (length?: number): FakeHandler =>
  ({ body }, response) => {
    const data = (body!.input as string[]).map((input, index) => {
      const embedding = vector(length)
      embedding[0] = Number(input)
      return { index, embedding }
    })
    sendJson(response, 200, { data: data.reverse() })
  }

const failure = async (promise: Promise<unknown>): Promise<AiError> => {
  const error = await promise.then(
    () => null,
    (thrown: unknown) => thrown,
  )
  expect(error).toBeInstanceOf(AiError)
  return error as AiError
}

describe('not configured', () => {
  it('has no client, and a route that needs one answers 503', () => {
    expect(createAiClient(null)).toBeNull()
    expect(() => requireAi(null)).toThrow(expect.objectContaining({ statusCode: 503, code: 'ai_not_configured' }))
  })
})

describe('the request', () => {
  it.each(cases.requests)('$name', async ({ input, body }) => {
    provider.answer(okStream)
    await client().chat(input)
    const [request] = provider.requests
    expect(request!.path).toBe('/v1/chat/completions')
    expect(request!.headers.authorization).toBe('Bearer secret-key')
    expect(request!.body).toEqual(body)
  })

  it('takes a picked model and a base URL that ends with a slash', async () => {
    provider.answer(okStream)
    await client({ baseUrl: `${provider.url}/` }).chat({ ...hi, model: 'other-model' })
    expect(provider.requests[0]).toMatchObject({ path: '/v1/chat/completions', body: { model: 'other-model' } })
  })
})

describe('the streamed answer', () => {
  it.each(cases.streams)('$name', async ({ chunks, expect: expected, error }) => {
    provider.answer((_request, response) => sendStream(response, chunks))
    const answer = client().chat(hi)
    if (error) {
      expect((await failure(answer)).code).toBe(error)
      return
    }
    const toolCalls = expected!.toolCalls.map((call) => ({ ...call, id: call.id ?? expect.stringMatching(/^call_./) }))
    expect(await answer).toEqual({ ...expected, toolCalls })
  })

  it('gives text as it arrives, then tool calls, then done', async () => {
    let finish!: () => void
    const held = new Promise<void>((resolve) => (finish = resolve))
    provider.answer(async (_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write('data: {"choices":[{"delta":{"content":"one"}}]}\n\n')
      await held
      response.end(
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"f","arguments":"{}"}}]},' +
          '"finish_reason":"tool_calls"}]}\n\ndata: [DONE]\n\n',
      )
    })
    const events = client().streamChat(hi)
    expect((await events.next()).value).toEqual({ type: 'text', text: 'one' })
    finish()
    const rest = []
    for await (const event of events) rest.push(event.type)
    expect(rest).toEqual(['tool_call', 'done'])
  })
})

describe('failures', () => {
  it('reports a refusal without the key or what the provider wrote', async () => {
    provider.answer((_request, response) => sendJson(response, 401, { error: { message: 'bad secret-key: Hi' } }))
    const error = await failure(client().chat(hi))
    expect(error).toMatchObject({ code: 'rejected', status: 401 })
    expect(error.message).not.toMatch(/secret-key|Hi/)
  })

  it('does not follow a redirect', async () => {
    provider.answer((_request, response) => void response.writeHead(307, { location: '/elsewhere' }).end())
    expect((await failure(client().chat(hi))).code).toBe('unreachable')
    expect(provider.requests).toHaveLength(1)
  })

  it('reports a provider that is not there', async () => {
    expect((await failure(client({ baseUrl: 'http://127.0.0.1:1/v1' }).chat(hi))).code).toBe('unreachable')
  })

  it('gives up on a silent provider', async () => {
    provider.answer(() => {})
    expect((await failure(client({}, { timeoutMs: 50 }).chat(hi))).code).toBe('timeout')
  })

  it('gives up on a stream that stalls', async () => {
    provider.answer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write('data: {"choices":[{"delta":{"content":"one"}}]}\n\n')
    })
    expect((await failure(client({}, { timeoutMs: 50 }).chat(hi))).code).toBe('timeout')
  })

  it('does not count the time the caller takes as silence', async () => {
    provider.answer(okStream)
    let text = ''
    for await (const event of client({}, { timeoutMs: 100 }).streamChat(hi)) {
      if (event.type === 'text') text += event.text
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    expect(text).toBe('Hello')
  })

  it('stops when the caller gives up', async () => {
    provider.answer(() => {})
    const controller = new AbortController()
    const answer = client().chat({ ...hi, signal: controller.signal })
    setTimeout(() => controller.abort(new Error('gone')), 20)
    await expect(answer).rejects.toThrow('gone')
  })
})

describe('embeddings', () => {
  it('sends batches with the column size and keeps the order', async () => {
    provider.answer(embeddings())
    const texts = Array.from({ length: 70 }, (_, i) => String(i))
    const vectors = await client().embed(texts)
    expect(vectors.map((v) => v[0])).toEqual(texts.map(Number))
    expect(provider.requests.map((r) => (r.body!.input as string[]).length)).toEqual([64, 6])
    expect(provider.requests[0]).toMatchObject({
      path: '/v1/embeddings',
      body: { model: 'embedding-model', dimensions: EMBEDDING_DIMENSIONS },
    })
  })

  it('leaves dimensions out for a server that refuses it', async () => {
    provider.answer((request, response) =>
      'dimensions' in request.body!
        ? sendJson(response, 400, { error: { message: 'dimensions is not supported' } })
        : embeddings()(request, response),
    )
    const ai = client()
    await ai.embed(['1'])
    await ai.embed(['2'])
    expect(provider.requests.map((r) => 'dimensions' in r.body!)).toEqual([true, false, false])
  })

  it('turns embeddings off after a vector of the wrong length', async () => {
    provider.answer(embeddings(768))
    const ai = client()
    const error = await failure(ai.embed(['1']))
    expect(error.code).toBe('embeddings_unavailable')
    expect(error.message).toContain('embedding-model gives vectors of length 768')
    expect(ai.embeddingsAvailable).toBe(false)
    expect((await failure(ai.embed(['1']))).code).toBe('embeddings_unavailable')
    expect(provider.requests).toHaveLength(1)
  })

  it('is off without an embedding model', async () => {
    const ai = client({ embeddingModel: null })
    expect(ai.embeddingsAvailable).toBe(false)
    expect((await failure(ai.embed(['1']))).code).toBe('embeddings_unavailable')
    expect(provider.requests).toHaveLength(0)
  })

  it.each([
    ['too few vectors', { data: [] }],
    ['a vector that is not numbers', { data: [{ index: 0, embedding: 'AAAA' }] }],
    ['a wrong position', { data: [{ index: 5, embedding: vector() }] }],
  ])('refuses %s', async (_name, body) => {
    provider.answer((_request, response) => sendJson(response, 200, body))
    expect((await failure(client().embed(['1']))).code).toBe('bad_response')
  })
})

describe('the model list', () => {
  it('gives the ids', async () => {
    provider.answer((_request, response) => sendJson(response, 200, { data: [{ id: 'b' }, { id: 'a' }, {}] }))
    expect(await client().listModels()).toEqual(['b', 'a'])
    expect(provider.requests[0]).toMatchObject({ method: 'GET', path: '/v1/models' })
  })
})

describe('a stored provider', () => {
  const named = (options?: AiClientOptions) => client({}, { name: 'Our Groq', ...options })
  // Some providers repeat the key and the prompt in their errors.
  const said = 'Incorrect API key provided: secret-key'

  it.each([
    [401, said, 'Our Groq refused the key. Ask an administrator to replace it.'],
    [403, said, 'Our Groq refused the key. Ask an administrator to replace it.'],
    [402, said, 'Our Groq is out of credit. Ask an administrator to check the account.'],
    [429, 'insufficient_quota', 'Our Groq is out of credit. Ask an administrator to check the account.'],
    [400, 'Your credit balance is too low', 'Our Groq is out of credit. Ask an administrator to check the account.'],
    [404, said, 'Our Groq does not have this model. Pick another one.'],
    [429, 'slow down', 'Our Groq gets too many requests right now. Try again in a minute.'],
    [500, said, 'Our Groq refused the request (HTTP 500).'],
  ])('says what is wrong for HTTP %i (%s), without the words of the provider', async (status, text, message) => {
    provider.answer((_request, response) => sendJson(response, status, { error: { message: text } }))
    const read = () => named().streamChat(hi)[Symbol.asyncIterator]().next()
    for (const error of [await failure(named().chat(hi)), await failure(read())]) {
      expect([error.code, error.status, error.message]).toEqual(['rejected', status, message])
    }
  })

  it('names the provider when it does not answer in time or cannot be reached', async () => {
    provider.answer(() => {})
    expect((await failure(named({ timeoutMs: 50 }).chat(hi))).message).toBe('Our Groq did not answer in time.')
    const fetch = async () => Promise.reject(new Error('ECONNREFUSED 10.0.0.1'))
    expect((await failure(named({ fetch }).chat(hi))).message).toBe('Our Groq is not reachable.')
  })

  it('asks for the list of models with what the provider needs for it', async () => {
    provider.answer((_request, response) => sendJson(response, 200, { data: [{ id: 'a' }] }))
    const models = { query: '?limit=1000', headers: { 'anthropic-version': '2023-06-01' } }
    expect(await named({ models }).listModels()).toEqual(['a'])
    const [{ path, headers }] = provider.requests as [(typeof provider.requests)[0]]
    expect(path).toBe('/v1/models?limit=1000')
    expect(headers).toMatchObject({ 'anthropic-version': '2023-06-01', authorization: 'Bearer secret-key' })
  })
})

describe('a call that the provider refuses', () => {
  const tools = [{ name: 'search', description: '', parameters: {} }]
  const ask = (name?: string) => failure(client({}, name ? { name } : {}).chat({ ...hi, tools }))
  const unknown = `tool call validation failed: attempted to call tool 'get_me' which was not in request.tools`
  const wrong = `tool call validation failed: parameters for tool search did not match schema: errors: [secret]`

  it('names the tool, without what the provider wrote', async () => {
    for (const [message, tool] of [
      [unknown, 'get_me'],
      [wrong, 'search'],
      ['Failed to call a function. Please adjust your prompt.', null],
    ] as const) {
      const error = { message, code: 'tool_use_failed', failed_generation: 'secret' }
      provider.answer((_request, response) => sendJson(response, 400, { error }))
      for (const name of [undefined, 'Groq']) {
        const refusal = await ask(name)
        expect(refusal).toBeInstanceOf(ToolCallRefused)
        expect(refusal).toMatchObject({ code: 'rejected', status: 400, tool })
        expect(refusal.message).not.toContain('secret')
      }
    }
  })

  it('is seen in the middle of an answer too', async () => {
    const chunk = `data: ${JSON.stringify({ error: { message: unknown, code: 'tool_use_failed' } })}\n\n`
    provider.answer((_request, response) => sendStream(response, [chunk]))
    expect(await ask()).toMatchObject({ code: 'rejected', tool: 'get_me' })
  })

  it('is not any other refusal', async () => {
    for (const [status, message] of [
      [400, 'The model is overloaded with tools'],
      [401, unknown],
    ] as const) {
      provider.answer((_request, response) => sendJson(response, status, { error: { message } }))
      expect(await ask()).not.toBeInstanceOf(ToolCallRefused)
    }
  })
})
