import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { plainAddress, readTrace, TRACE_EVENTS_MAX } from './trace.js'
import { zipEntries, zipText } from './zip.js'

const SAMPLE = fileURLToPath(new URL('../../../../tests/reports/playwright-trace.zip', import.meta.url))

/** A zip with these files. */
function zipOf(files: Record<string, string>): Buffer {
  const parts: Buffer[] = []
  const list: Buffer[] = []
  let offset = 0
  for (const [name, text] of Object.entries(files)) {
    const packed = deflateRawSync(text)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt16LE(name.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(8, 10)
    entry.writeUInt32LE(packed.length, 20)
    entry.writeUInt32LE(Buffer.byteLength(text), 24)
    entry.writeUInt16LE(name.length, 28)
    entry.writeUInt32LE(offset, 42)
    list.push(entry, Buffer.from(name))
    parts.push(head, Buffer.from(name), packed)
    offset += 30 + name.length + packed.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, ...list, end])
}
const lines = (...values: object[]) => values.map((value) => JSON.stringify(value)).join('\n')
const START = { type: 'context-options', version: 9, wallTime: Date.UTC(2026, 11, 1), monotonicTime: 1_000 }

let folder: TempFolder
beforeEach(async () => {
  folder = await tempFolder()
})
afterEach(() => folder.remove())
async function readOne(files: Record<string, string>) {
  await writeFile(folder.at('trace.zip'), zipOf(files))
  return readTrace(folder.at('trace.zip'))
}

it('reads the errors of the console and the failed requests of the sample', async () => {
  const { events, problem } = await readTrace(SAMPLE)
  expect(problem).toBeNull()
  expect(events).toEqual([
    {
      type: 'request',
      at: new Date('2026-12-29T03:40:58.351Z'),
      method: 'POST',
      url: 'http://127.0.0.1:4567/api/pay',
      status: 500,
      durationMs: 3,
    },
    {
      type: 'console',
      at: expect.any(Date),
      text:
        'Failed to load resource: the server responded with a status of 500 (Internal Server Error)\n' +
        '    at http://127.0.0.1:4567/api/pay:1',
    },
    { type: 'console', at: expect.any(Date), text: 'payment failed 500\n    at http://127.0.0.1:4567/:1' },
  ])
  // The clock of the page and the one of the requests are the same.
  expect(events[1]!.at.getTime() - events[0]!.at.getTime()).toBeLessThan(100)
})

it('passes on no header, cookie or body', async () => {
  const zip = readFileSync(SAMPLE)
  const network = await zipText(zip, zipEntries(zip)!.get('1-trace.network')!, 1_000_000)
  expect(network).toMatch(/cookie/i)
  const { events } = await readTrace(SAMPLE)
  expect(Object.keys(events[0]!).sort()).toEqual(['at', 'durationMs', 'method', 'status', 'type', 'url'])
  expect(JSON.stringify(events)).not.toMatch(/cookie|header|Mozilla/i)
})

it('reads errors that nobody caught, and requests without an answer', async () => {
  const request = { method: 'GET', url: 'http://127.0.0.1:1/a?token=abc&page=2#part' }
  const { events } = await readOne({
    '0-trace.trace': lines(
      START,
      {
        type: 'event',
        method: 'pageError',
        time: 1_500,
        params: { error: { error: { message: 'nope', name: 'TypeError', stack: 'TypeError: nope\n    at a.js:1:2' } } },
      },
      { type: 'console', messageType: 'log', text: 'hello', time: 1_600 },
      { type: 'console', messageType: 'error', text: 'GET http://x.test/a?key=abc failed', time: 1_700 },
    ),
    '0-trace.network': lines(
      {
        type: 'resource-snapshot',
        snapshot: { startedDateTime: '2026-12-01T00:00:00.100Z', time: 1.4, request, response: { status: -1 } },
      },
      {
        type: 'resource-snapshot',
        snapshot: { startedDateTime: '2026-12-01T00:00:00.200Z', time: 1, request, response: { status: 302 } },
      },
    ),
  })
  expect(events).toEqual([
    expect.objectContaining({ type: 'request', url: 'http://127.0.0.1:1/a?token&page', status: null, durationMs: 1 }),
    { type: 'console', at: new Date('2026-12-01T00:00:00.500Z'), text: 'TypeError: nope\n    at a.js:1:2' },
    { type: 'console', at: new Date('2026-12-01T00:00:00.700Z'), text: 'GET http://x.test/a?key failed' },
  ])
})

describe('a trace that cannot be used', () => {
  it('is said so', async () => {
    expect(await readTrace(folder.at('none.zip'))).toEqual({ events: [], problem: expect.stringContaining('missing') })
    await folder.write('text.zip', 'not a zip')
    expect((await readTrace(folder.at('text.zip'))).problem).toContain('cannot be read')
    expect((await readOne({ '0-trace.trace': lines({ ...START, version: 10 }) })).problem).toContain(
      'does not know yet',
    )
  })

  it('is cut when it repeats itself', async () => {
    const said = { type: 'console', messageType: 'error', text: 'again', time: 1_000 }
    const { events, problem } = await readOne({ '0-trace.trace': lines(START, ...Array(500).fill(said)) })
    expect(events).toHaveLength(TRACE_EVENTS_MAX)
    expect(problem).toContain('first errors')
  })

  it('is not unpacked beyond the limit, also when it lies about its size', async () => {
    const zip = zipOf({ 'a.trace': 'a'.repeat(100_000) })
    const entry = zipEntries(zip)!.get('a.trace')!
    expect(await zipText(zip, { ...entry, size: 10 }, 1_000)).toBeNull()
    expect(await zipText(zip, entry, 1_000)).toBeNull()
    expect(await zipText(zip, entry, 100_000)).toHaveLength(100_000)
  })
})

it.each([
  ['https://ada:pw@x.test/a/b?token=1&token=2', 'https://x.test/a/b?token'],
  ['data:text/html,secret', 'data:…'],
  ['/relative?x=1', '/relative'],
])('writes %s as %s', (address, plain) => expect(plainAddress(address)).toBe(plain))
