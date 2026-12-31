// The answer of an assistant, read as it is written. EventSource cannot send a body, so the stream is read by hand.
import { API_BASE_PATH, ChatStreamEventSchema, type ChatStreamEvent } from '@adlc/contracts'
import { FAILED, refusalOf } from './callApi.ts'

/** Server-sent events, which arrive cut at any point. Gives the data of every complete event. */
export class EventParser {
  private rest = ''
  private data: string[] = []

  push(text: string): string[] {
    const lines = (this.rest + text).split('\n')
    this.rest = lines.pop()!
    return lines.flatMap((raw) => {
      const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
      if (line === '') {
        const event = this.data.join('\n')
        this.data = []
        return event ? [event] : []
      }
      // Everything else is a keep-alive.
      if (line.startsWith('data:')) this.data.push(line.slice(line.startsWith('data: ') ? 6 : 5))
      return []
    })
  }
}

function parseEvent(data: string): ChatStreamEvent | null {
  try {
    // An event this version of the app does not know is left out.
    return ChatStreamEventSchema.safeParse(JSON.parse(data)).data ?? null
  } catch {
    return null
  }
}

/**
 * How it went. `refused`: nothing was streamed, so what the person sent was not taken. `cut`: the connection ended
 * before the answer did. `stopped`: by the signal.
 */
export type StreamEnd = { end: 'finished' | 'cut' | 'stopped' } | { end: 'refused'; problem: string }

export async function streamChat(
  path: `/${string}`,
  body: unknown,
  signal: AbortSignal,
  onEvent: (event: ChatStreamEvent) => void,
): Promise<StreamEnd> {
  let opened = false
  let finished = false
  try {
    const response = await fetch(API_BASE_PATH + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    if (!response.ok || !response.body) return { end: 'refused', problem: (await refusalOf(response)).problem }
    opened = true
    const parser = new EventParser()
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      for (const data of parser.push(value)) {
        const event = parseEvent(data)
        if (!event) continue
        if (event.type === 'done' || event.type === 'error') finished = true
        onEvent(event)
      }
    }
  } catch {
    if (signal.aborted) return { end: 'stopped' }
    if (!opened) return { end: 'refused', problem: FAILED }
  }
  return { end: finished ? 'finished' : 'cut' }
}
