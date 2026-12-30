// What the browser said during a failed Playwright test, from the trace that Playwright writes. A trace also holds
// cookies, headers, bodies and pictures. Nothing of that is read, and the file never leaves this computer.
import { readFile, stat } from 'node:fs/promises'
import { z } from 'zod'
import { cut } from '@adlc/core/reports'
import { zipEntries, zipText } from '@adlc/core/reports'

/** The format is not documented and can change with any version, so only the ones that were looked at are read. */
const VERSIONS = new Set([7, 8, 9])
const FILE_MAX_BYTES = 200 * 1024 * 1024
const ENTRY_MAX_BYTES = 50 * 1024 * 1024
/** Of one trace. A page that fails in a loop says nothing new. */
export const TRACE_EVENTS_MAX = 200
const TEXT_MAX = 10_000
const URL_MAX = 2_000

export type BrowserEvent =
  | { type: 'console'; at: Date; text: string }
  | { type: 'request'; at: Date; method: string; url: string; status: number | null; durationMs: number }

export interface TraceReading {
  events: BrowserEvent[]
  /** Why there may be something missing. Its message is for the person. */
  problem: string | null
}

const Place = z.object({ url: z.string(), lineNumber: z.number().optional(), line: z.number().optional() }).nullish()
const Start = z.object({
  type: z.literal('context-options'),
  version: z.number(),
  wallTime: z.number(),
  monotonicTime: z.number(),
})
const ConsoleError = z.object({
  type: z.literal('console'),
  messageType: z.literal('error'),
  text: z.string(),
  time: z.number(),
  location: Place,
})
/** An error in the page that nobody caught. */
const PageError = z.object({
  type: z.literal('event'),
  method: z.literal('pageError'),
  time: z.number(),
  params: z.object({
    error: z.object({
      error: z.object({ message: z.string(), name: z.string().nullish(), stack: z.string().nullish() }),
    }),
  }),
})
const RequestSnapshot = z.object({
  type: z.literal('resource-snapshot'),
  snapshot: z.object({
    startedDateTime: z.string(),
    time: z.number(),
    request: z.object({ method: z.string(), url: z.string() }),
    response: z.object({ status: z.number() }),
  }),
})

/** The address without the values of its query and without what stands behind #: both can hold a secret. */
export function plainAddress(address: string): string {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return cut(address.replace(/[?#][\s\S]*$/, ''), URL_MAX)
  }
  if (!/^https?:$/.test(url.protocol)) return `${url.protocol}…`
  const names = [...new Set(url.searchParams.keys())].map((name) => encodeURIComponent(name))
  return cut(`${url.origin}${url.pathname}${names.length > 0 ? `?${names.join('&')}` : ''}`, URL_MAX)
}

const ADDRESS = /\bhttps?:\/\/[^\s"'<>()]+/g
const textOf = (text: string) => cut(text, TEXT_MAX).replace(ADDRESS, plainAddress)

/** One JSON object in each line. */
function* objectsIn(text: string): Generator<unknown> {
  for (const line of text.split('\n')) {
    if (!line) continue
    try {
      yield JSON.parse(line)
    } catch {
      // The last line of a trace that was cut.
    }
  }
}

function consoleEvents(text: string): BrowserEvent[] | null {
  const events: BrowserEvent[] = []
  let clock: z.infer<typeof Start> | undefined
  for (const value of objectsIn(text)) {
    const start = Start.safeParse(value).data
    if (start) {
      if (!VERSIONS.has(start.version)) return null
      clock = start
      continue
    }
    if (!clock) continue
    const { wallTime, monotonicTime } = clock
    const at = (time: number) => new Date(wallTime + time - monotonicTime)
    const said = ConsoleError.safeParse(value).data
    if (said) {
      const line = said.location?.lineNumber
      const place = said.location?.url
        ? `\n    at ${plainAddress(said.location.url)}${line === undefined ? '' : `:${line + 1}`}`
        : ''
      events.push({ type: 'console', at: at(said.time), text: textOf(said.text) + place })
      continue
    }
    const thrown = PageError.safeParse(value).data
    if (thrown) {
      const { message, name, stack } = thrown.params.error.error
      events.push({ type: 'console', at: at(thrown.time), text: textOf(stack || `${name || 'Error'}: ${message}`) })
    }
  }
  return events
}

function failedRequests(text: string): BrowserEvent[] {
  const events: BrowserEvent[] = []
  for (const value of objectsIn(text)) {
    const snapshot = RequestSnapshot.safeParse(value).data?.snapshot
    if (!snapshot) continue
    const { request, response, startedDateTime, time } = snapshot
    // Without an answer the status is -1.
    const status = response.status >= 100 && response.status <= 599 ? response.status : null
    const at = new Date(startedDateTime)
    if ((status !== null && status < 400) || Number.isNaN(at.getTime()) || !/^[A-Z]{1,20}$/.test(request.method))
      continue
    const durationMs = Math.max(0, Math.round(time))
    events.push({ type: 'request', at, method: request.method, url: plainAddress(request.url), status, durationMs })
  }
  return events
}

/** The console errors and the failed requests in a trace, in the order of time. */
export async function readTrace(file: string): Promise<TraceReading> {
  const nothing = (problem: string): TraceReading => ({ events: [], problem })
  let zip: Buffer
  try {
    if ((await stat(file)).size > FILE_MAX_BYTES) return nothing('The trace of the browser is too large to read.')
    zip = await readFile(file)
  } catch {
    return nothing('The trace of the browser is missing.')
  }
  const entries = zipEntries(zip)
  if (!entries) return nothing('The trace of the browser cannot be read.')
  const events: BrowserEvent[] = []
  let problem: string | null = null
  for (const [name, entry] of entries) {
    // The other files are the content of pages, pictures and attachments.
    const isTrace = /^[^/]+\.trace$/.test(name)
    if (!isTrace && !/^[^/]+\.network$/.test(name)) continue
    const text = await zipText(zip, entry, ENTRY_MAX_BYTES)
    if (text === null) {
      problem = 'A part of the trace of the browser cannot be read.'
      continue
    }
    const found = isTrace ? consoleEvents(text) : failedRequests(text)
    if (!found) return nothing('The trace of the browser is from a version of Playwright that ADLC does not know yet.')
    events.push(...found)
  }
  events.sort((a, b) => a.at.getTime() - b.at.getTime())
  if (events.length <= TRACE_EVENTS_MAX) return { events, problem }
  return { events: events.slice(0, TRACE_EVENTS_MAX), problem: 'Only the first errors of the browser were kept.' }
}
