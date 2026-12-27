import type { PlatformEvent } from '@adlc/contracts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ME, startPlatform, TOKEN } from '../testing/platform.js'
import { PlatformClient, PlatformError } from './client.js'
import type { ConnectionState } from './connection.js'
import { readEvents } from './eventStream.js'
import { LiveEvents } from './liveEvents.js'

let platform: Awaited<ReturnType<typeof startPlatform>>
let live: LiveEvents
let events: PlatformEvent[]
beforeEach(async () => {
  platform = await startPlatform()
  events = []
  const call = <T>(work: (client: PlatformClient) => Promise<T>) => work(new PlatformClient(platform.url, TOKEN))
  live = new LiveEvents({ call }, (event) => events.push(event), 5)
})
afterEach(async () => {
  live.dispose()
  await platform.close()
})

const connected = (userId = ME.user.id): ConnectionState => ({
  status: 'connected',
  url: platform.url,
  me: { ...ME, user: { ...ME.user, id: userId } } as never,
})
const streams = () => platform.requests.filter(({ path }) => path.endsWith('/events')).length
const CHANGED: PlatformEvent = {
  type: 'run.changed',
  projectKey: 'DEMO',
  runId: '3f0f3c58-6a3c-4e0b-9d5c-0a4d1a6f6f10',
  action: 'started',
  actorId: null,
}

it('says when it is ready, and then what changes', async () => {
  live.update(connected())
  live.update(connected())
  await vi.waitFor(() => expect(events).toEqual([{ type: 'ready' }]))
  platform.tell({ type: 'later.version' } as never)
  platform.tell(CHANGED)
  await vi.waitFor(() => expect(events).toEqual([{ type: 'ready' }, CHANGED]))
  expect(streams()).toBe(1)
})

it('connects again after the platform was away, and is then ready again', async () => {
  platform.isDown = true
  live.update(connected())
  await vi.waitFor(() => expect(streams()).toBeGreaterThan(1))
  live.update({ status: 'offline', url: platform.url, reason: '' })
  platform.isDown = false
  await vi.waitFor(() => expect(events).toEqual([{ type: 'ready' }]))
})

it('stops when the person signs out or the token is refused, and starts for the next person', async () => {
  live.update(connected())
  await vi.waitFor(() => expect(events).toHaveLength(1))
  live.update({ status: 'signedOut' })
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(streams()).toBe(1)
  live.update(connected('3f0f3c58-6a3c-4e0b-9d5c-0a4d1a6f6f09'))
  await vi.waitFor(() => expect(streams()).toBe(2))
  live.update({ status: 'signedOut' })
  platform.tokens.clear()
  live.update(connected())
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(streams()).toBe(3)
})

it('reads events however they are cut into pieces', async () => {
  const bytes = new TextEncoder().encode(
    ': alive\n\nevent: x\ndata: {"a":"é"}\n\ndata: one\r\ndata: two\r\n\r\ndata: cut',
  )
  const pieces = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(new Uint8Array([byte]))
      controller.close()
    },
  })
  const heard = vi.fn()
  const read: string[] = []
  for await (const data of readEvents(pieces as never, heard)) read.push(data)
  expect(read).toEqual(['{"a":"é"}', 'one\ntwo'])
  expect(heard).toHaveBeenCalled()
})

it('gives the error code of the platform, so that callers can tell problems apart', async () => {
  const client = new PlatformClient(platform.url, TOKEN)
  const input = { workflowId: ME.user.id, harness: 'copilot', prompt: 'x', clientId: 'window-0001' }
  const error = await client.startRun('DEMO', input).catch((reason: unknown) => reason)
  expect(error).toBeInstanceOf(PlatformError)
  expect(error).toMatchObject({ failure: 'unexpected', code: 'missing_harnesses' })
})
