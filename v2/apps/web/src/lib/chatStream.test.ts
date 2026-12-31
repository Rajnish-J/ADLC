import { afterEach, expect, it, vi } from 'vitest'
import type { ChatStreamEvent } from '@adlc/contracts'
import { EventParser, streamChat } from './chatStream.ts'

afterEach(() => vi.unstubAllGlobals())

const TEXT = '{"type":"text","text":"Zoë"}'
const DONE = '{"type":"done","reason":"complete"}'

it('reads events however they are cut', () => {
  const stream = `: keep-alive\n\ndata: ${TEXT}\n\nevent: x\r\ndata: a\r\ndata: b\r\n\r\ndata: ${DONE}\n\n`
  for (const size of [1, 2, 7, stream.length]) {
    const parser = new EventParser()
    const events: string[] = []
    for (let i = 0; i < stream.length; i += size) events.push(...parser.push(stream.slice(i, i + size)))
    expect(events, `in pieces of ${size}`).toEqual([TEXT, 'a\nb', DONE])
  }
})

/** Answers with a stream of these bytes. It stays open when `failure` is undefined, unless `close`. */
function answer(chunks: (string | Uint8Array)[], end: 'close' | 'fail' | 'hang' = 'close') {
  const fetch = vi.fn(async (_url: string, { signal }: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk)
        }
        if (end === 'close') controller.close()
        signal!.addEventListener('abort', () => controller.error(new DOMException('Stopped', 'AbortError')))
      },
      pull(controller) {
        if (end === 'fail') controller.error(new Error('lost'))
      },
    })
    return new Response(body)
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

async function read(signal = new AbortController().signal, onEvent?: () => void) {
  const events: ChatStreamEvent[] = []
  const result = await streamChat('/chat/sessions/1/turns', { content: 'Hi' }, signal, (event) => {
    events.push(event)
    onEvent?.()
  })
  return { result, events }
}

it('sends the body and gives every event it knows, also with a letter cut in two', async () => {
  const bytes = new TextEncoder().encode(`data: ${TEXT}\n\ndata: {"type":"new"}\n\ndata: nonsense\n\ndata: ${DONE}\n\n`)
  const middle = bytes.indexOf(0xc3) + 1
  const fetch = answer([bytes.slice(0, middle), bytes.slice(middle)])
  const { result, events } = await read()
  expect(result).toEqual({ end: 'finished' })
  expect(events).toEqual([
    { type: 'text', text: 'Zoë' },
    { type: 'done', reason: 'complete' },
  ])
  expect(fetch).toHaveBeenCalledWith(
    '/api/v1/chat/sessions/1/turns',
    expect.objectContaining({ method: 'POST', body: '{"content":"Hi"}' }),
  )
})

it('says when the answer was cut off', async () => {
  for (const end of ['close', 'fail'] as const) {
    answer([`data: ${TEXT}\n\n`], end)
    expect((await read()).result, end).toEqual({ end: 'cut' })
  }
})

it('counts an error of the assistant as the end', async () => {
  answer(['data: {"type":"error","error":"ai_unavailable","message":"Down."}\n\n'])
  expect((await read()).result).toEqual({ end: 'finished' })
})

it('stops', async () => {
  const controller = new AbortController()
  answer([`data: ${TEXT}\n\n`], 'hang')
  const { result, events } = await read(controller.signal, () => controller.abort())
  expect(result).toEqual({ end: 'stopped' })
  expect(events).toHaveLength(1)
})

it('gives the reason when nothing was streamed', async () => {
  const refusal = Response.json({ error: 'chat_busy', message: 'Wait for the answer.' }, { status: 409 })
  vi.stubGlobal('fetch', async () => refusal)
  expect((await read()).result).toEqual({ end: 'refused', problem: 'Wait for the answer.' })
  vi.stubGlobal('fetch', async () => Promise.reject(new Error('offline')))
  expect((await read()).result).toEqual({ end: 'refused', problem: expect.stringMatching(/try again/) })
})
