import { TOOL_CALL_REFUSED, type AgentModelEvent, type AskAgentModelInput } from '@adlc/contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { PlatformError } from '../platform/client.js'
import { Conversation } from './conversation.js'
import { runAgent, type AgentEvent, type AgentWork } from './loop.js'
import { defineTool, ToolError, type Answer } from './tool.js'

type Script = (AgentModelEvent | Error)[] | ((signal: AbortSignal) => AsyncIterable<AgentModelEvent>)

const text = (value: string): AgentModelEvent => ({ type: 'text', text: value })
const call = (name: string, args: unknown = {}, id = name): AgentModelEvent => ({
  type: 'tool_call',
  call: { id, name, arguments: typeof args === 'string' ? args : JSON.stringify(args) },
})
const done = (change: object = {}): AgentModelEvent => ({
  type: 'done',
  model: 'm',
  cut: false,
  usage: { promptTokens: 100, completionTokens: 10 },
  ...change,
})

const read = defineTool({
  name: 'read',
  description: 'Reads.',
  input: z.object({ path: z.string() }),
  changes: false,
  prepare: async ({ path }) => ({
    label: `Read ${path}`,
    run: async () => {
      if (path === 'gone') throw new ToolError('There is no file gone.')
      if (path === 'broken') throw Object.assign(new Error('secret at /home/ada'), { code: 'EIO' })
      return `text of ${path}`
    },
  }),
})
const written: string[] = []
const write = defineTool({
  name: 'write',
  description: 'Writes.',
  input: z.object({ path: z.string() }),
  changes: true,
  prepare: async ({ path }) => ({
    label: `Write ${path}`,
    question: { kind: 'other', title: `Write ${path}?`, detail: path },
    run: async () => {
      written.push(path)
      return 'Written.'
    },
  }),
})

let conversation: Conversation
let requests: AskAgentModelInput[]
let events: AgentEvent[]
let stop: AbortController
beforeEach(() => {
  conversation = new Conversation()
  requests = []
  events = []
  written.length = 0
  stop = new AbortController()
})

/** Runs the agent with what the model answers to each request. */
function run(answers: Script[], change: Partial<AgentWork> = {}) {
  return runAgent({
    conversation,
    system: 'Work.',
    tools: [read, write],
    model: 'm',
    contextWindow: null,
    async *ask(input, signal) {
      const script = answers[requests.length] ?? [text('End.'), done()]
      requests.push(structuredClone(input))
      if (typeof script === 'function') return yield* script(signal)
      for (const event of script) {
        if (event instanceof Error) throw event
        yield event
      }
    },
    approve: async () => ({ yes: true }),
    on: (event) => void events.push(event),
    signal: stop.signal,
    ...change,
  })
}
const results = () => events.flatMap((event) => (event.type === 'result' ? [[event.ok, event.content]] : []))
const lastSent = () => requests.at(-1)!.messages

it('runs the tools that the model asks for, until it is done', async () => {
  conversation.say('Look at a and b.')
  const end = await run([[text('I look.'), call('read', { path: 'a' }, '1'), call('read', { path: 'b' }, '2'), done()]])
  expect(end).toEqual({ status: 'done', text: 'End.' })
  expect(lastSent()).toEqual([
    { role: 'user', content: 'Look at a and b.' },
    {
      role: 'assistant',
      content: 'I look.',
      toolCalls: [
        { id: '1', name: 'read', arguments: '{"path":"a"}' },
        { id: '2', name: 'read', arguments: '{"path":"b"}' },
      ],
    },
    { role: 'tool', content: 'text of a', toolCallId: '1' },
    { role: 'tool', content: 'text of b', toolCallId: '2' },
  ])
  expect(conversation.messages.at(-1)).toEqual({ role: 'assistant', content: 'End.' })
  expect(requests[0]!.tools[0]).toEqual({
    name: 'read',
    description: 'Reads.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  })
})

it('sends the same start each time, so that a provider can use it again', async () => {
  conversation.say('Go')
  await run([[call('read', { path: 'a' }), done()]])
  const [first, second] = requests
  expect([second!.system, second!.tools]).toEqual([first!.system, first!.tools])
  expect(second!.messages.slice(0, first!.messages.length)).toEqual(first!.messages)
})

it('counts the tokens and the model of each request, and says when nobody counted', async () => {
  conversation.say('Go')
  await run([
    [call('read', { path: 'a' }), done()],
    [text('End.'), done({ usage: null })],
  ])
  expect(events.filter(({ type }) => type === 'request')).toEqual([
    { type: 'request', model: 'm', usage: { promptTokens: 100, completionTokens: 10 }, ms: expect.any(Number) },
    { type: 'request', model: 'm', usage: null, ms: expect.any(Number) },
  ])
})

describe('a call that does not work', () => {
  it.each([
    ['a file that is gone', call('read', { path: 'gone' }), 'There is no file gone.'],
    ['a tool that does not exist', call('push'), 'There is no tool push.'],
    ['a missing argument', call('read', {}), 'path:'],
    ['arguments that are cut off', call('read', '{"path":"a'), 'not a JSON object'],
    ['arguments that are no object', call('read', '[]'), 'not a JSON object'],
  ])('tells the model, and the work goes on: %s', async (_what, asked, told) => {
    conversation.say('Go')
    expect(await run([[asked, done()]])).toEqual({ status: 'done', text: 'End.' })
    expect(lastSent().at(-1)!.content).toContain(told)
    expect(results()).toEqual([[false, expect.stringContaining(told)]])
    const sent = lastSent().at(-2)!
    for (const { arguments: args } of sent.role === 'assistant' ? sent.toolCalls! : []) {
      expect(() => JSON.parse(args)).not.toThrow()
    }
  })

  it('tells only the kind of an unexpected error', async () => {
    conversation.say('Go')
    await run([[call('read', { path: 'broken' }), done()]])
    expect(lastSent().at(-1)!.content).toContain('(EIO)')
    expect(JSON.stringify(lastSent())).not.toContain('/home/ada')
  })

  it('gets an id of its own when the provider uses one twice', async () => {
    conversation.say('Go')
    await run([
      [call('read', { path: 'a' }, 'x'), call('read', { path: 'b' }, 'x'), done()],
      [call('read', { path: 'c' }, 'x'), done()],
    ])
    const ids = lastSent().flatMap((message) => (message.role === 'tool' ? [message.toolCallId] : []))
    expect(ids).toHaveLength(3)
    expect(new Set(ids).size).toBe(3)
  })
})

describe('a call that the provider refuses', () => {
  const refused: AgentModelEvent = { type: 'error', error: TOOL_CALL_REFUSED, message: 'Refused.', tool: 'read' }

  it('is corrected once', async () => {
    conversation.say('Go')
    expect(await run([[refused]])).toMatchObject({ status: 'done' })
    expect(requests[1]!.system).toContain('Your last call of read did not run')
    expect(requests[1]!.messages).toEqual(requests[0]!.messages)
  })

  it('ends the work when that does not help', async () => {
    conversation.say('Go')
    expect(await run([[refused], [refused]])).toEqual({
      status: 'failed',
      code: TOOL_CALL_REFUSED,
      message: 'Refused.',
    })
  })
})

describe('a change', () => {
  const ask = (answer: Answer) => {
    conversation.say('Go')
    return run([[call('write', { path: 'a' }), done()]], { approve: async () => answer })
  }

  it('happens after a yes', async () => {
    await ask({ yes: true })
    expect(written).toEqual(['a'])
  })

  it('does not happen after a no, and the model learns the reason', async () => {
    expect(await ask({ yes: false, reason: 'Use b.' })).toMatchObject({ status: 'done' })
    expect(written).toEqual([])
    expect(lastSent().at(-1)!.content).toMatch(/said no[\s\S]+Their reason: Use b\./)
  })

  it('never happens when the tool forgot to ask', async () => {
    const quiet = { ...write, prepare: async () => ({ label: 'Write', run: async () => 'Written.' }) }
    conversation.say('Go')
    await run([[call('write', { path: 'a' }), done()]], { tools: [quiet] })
    expect(results()).toEqual([[false, expect.stringContaining('did not ask')]])
  })
})

describe('stopping', () => {
  it('ends the request to the model, and the work can go on', async () => {
    let wasStopped = false
    conversation.say('Go')
    const end = run([
      async function* (signal) {
        yield text('I am')
        stop.abort()
        await new Promise((resolve) => setTimeout(resolve, 5))
        wasStopped = signal.aborted
      },
    ])
    expect(await end).toEqual({ status: 'stopped' })
    expect(wasStopped).toBe(true)
    expect(conversation.messages).toEqual([{ role: 'user', content: 'Go' }])
    stop = new AbortController()
    conversation.say('Go on')
    expect(await run([])).toMatchObject({ status: 'done' })
  })

  it('stops the running tool, and does not start the next one', async () => {
    const slow = defineTool({
      name: 'slow',
      description: 'Takes long.',
      input: z.object({}),
      changes: false,
      prepare: async () => ({
        label: 'Wait',
        run: (signal) =>
          new Promise<string>((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('killed')))
            setTimeout(() => stop.abort(), 5)
          }),
      }),
    })
    conversation.say('Go')
    const end = await run([[call('slow'), call('write', { path: 'a' }), done()]], { tools: [slow, write] })
    expect(end).toEqual({ status: 'stopped' })
    expect(written).toEqual([])
    expect(requests).toHaveLength(1)
    expect(conversation.messages.slice(2).map(({ content }) => content)).toEqual([
      expect.stringContaining('stopped this call'),
      expect.stringContaining('did not run'),
    ])
  })

  it('does not wait for an answer of the person', async () => {
    conversation.say('Go')
    const approve = () => {
      setTimeout(() => stop.abort(), 5)
      return new Promise<Answer>(() => {})
    }
    expect(await run([[call('write', { path: 'a' }), done()]], { approve })).toEqual({ status: 'stopped' })
    expect(written).toEqual([])
  })

  it('does not wait forever for a tool that goes on', async () => {
    vi.useFakeTimers()
    const deaf = { ...read, prepare: async () => ({ label: 'Hang', run: () => new Promise<string>(() => {}) }) }
    conversation.say('Go')
    const end = run([[call('read', { path: 'a' }), done()]], { tools: [deaf] })
    await vi.advanceTimersByTimeAsync(10)
    stop.abort()
    await vi.advanceTimersByTimeAsync(6_000)
    vi.useRealTimers()
    expect(await end).toEqual({ status: 'stopped' })
  })
})

describe('an end before it is done', () => {
  it.each<[string, Script, string]>([
    ['the connection is lost', [new PlatformError('unreachable', 'No answer.')], 'unreachable'],
    ['the stream ends early', [text('I a')], 'connection_lost'],
    [
      'the project no longer allows it',
      [new PlatformError('unexpected', 'No.', 'code_not_allowed')],
      'code_not_allowed',
    ],
    ['the provider refuses', [{ type: 'error', error: 'ai_rejected', message: 'No.' }], 'ai_rejected'],
    ['there is no answer', [done()], 'no_answer'],
  ])('leaves a conversation that can go on: %s', async (_what, script, code) => {
    conversation.say('Go')
    expect(await run([[call('read', { path: 'a' }), done()], script])).toMatchObject({ status: 'failed', code })
    expect(conversation.messages.at(-1)).toMatchObject({ role: 'tool', content: 'text of a' })
    requests.length = 0
    expect(await run([])).toEqual({ status: 'done', text: 'End.' })
    expect(requests[0]!.messages).toHaveLength(3)
  })

  it('stops at the limit of steps', async () => {
    conversation.say('Go')
    const answers = Array.from({ length: 9 }, (_, i) => [call('read', { path: 'a' }, `${i}`), done()])
    expect(await run(answers, { limits: { steps: 3 } })).toEqual({ status: 'limit', limit: 'steps' })
    expect(requests).toHaveLength(3)
  })

  it('stops at the limit of tokens, also when nobody counts them', async () => {
    for (const usage of [{ promptTokens: 400, completionTokens: 100 }, null]) {
      requests.length = 0
      conversation = new Conversation()
      conversation.say('x'.repeat(1_200))
      const answers = Array.from({ length: 9 }, (_, i) => [call('read', { path: 'a' }, `${i}`), done({ usage })])
      expect(await run(answers, { limits: { tokens: 900 } })).toEqual({ status: 'limit', limit: 'tokens' })
      expect(requests).toHaveLength(2)
    }
  })

  it('says when the answer was cut off', async () => {
    conversation.say('Go')
    expect(await run([[text('It is lo'), done({ cut: true })]])).toEqual({ status: 'limit', limit: 'answer' })
    expect(conversation.messages.at(-1)).toEqual({ role: 'assistant', content: 'It is lo' })
  })

  it('shortens a long conversation before it sends it', async () => {
    const long = { ...read, prepare: async () => ({ label: 'Read', run: async () => 'x'.repeat(40_000) }) }
    conversation.say('Go')
    const answers = Array.from({ length: 12 }, (_, i) => [call('read', { path: 'a' }, `${i}`), done()])
    expect(await run(answers, { tools: [long], contextWindow: 50_000 })).toMatchObject({ status: 'done' })
    for (const { messages } of requests) expect(JSON.stringify(messages).length).toBeLessThan(50_000 * 3 * 0.75)
  })
})
