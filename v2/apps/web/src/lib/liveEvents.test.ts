import type { PlatformEvent } from '@adlc/contracts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { concerns, listen, type LiveScope, type LiveSource } from './liveEvents.ts'

const by = { action: 'updated', actorId: null }
const story = (projectKey: string, storyNumber: number): PlatformEvent => ({
  type: 'story.changed',
  projectKey,
  storyNumber,
  ...by,
})
const project = (projectKey: string): PlatformEvent => ({ type: 'project.changed', projectKey, ...by })
const runId = crypto.randomUUID()
const run: PlatformEvent = { type: 'run.changed', projectKey: 'DEMO', runId, ...by }
const step: PlatformEvent = { type: 'step.changed', projectKey: 'DEMO', runId, stepId: 'plan-1', ...by }
const repo: PlatformEvent = { type: 'repo.changed', projectKey: 'DEMO', ...by }

const memory: PlatformEvent = {
  type: 'memory.changed',
  projectKey: 'DEMO',
  memoryId: crypto.randomUUID(),
  storyNumber: null,
  ...by,
}

const sessionId = crypto.randomUUID()
const debug: PlatformEvent = { type: 'debug.changed', projectKey: 'DEMO', runId, sessionId, ...by }

const benchmarkId = crypto.randomUUID()
const benchmark: PlatformEvent = { type: 'benchmark.changed', projectKey: 'DEMO', benchmarkId, ...by }

const DASHBOARD = {}
const BOARD = { projectKey: 'DEMO' }
const STORY = { projectKey: 'DEMO', storyNumber: 4 }
const RUNS = { projectKey: 'DEMO', runs: 'all' }
const RUN = { projectKey: 'DEMO', runs: runId }
const MEMORY = { projectKey: 'DEMO', memory: true }
const CODE = { projectKey: 'DEMO', repo: true }
const ENVIRONMENT = { projectKey: 'DEMO', environment: true }
const environment: PlatformEvent = { type: 'environment.changed', projectKey: 'DEMO', ...by }
const OTHER_RUN = { projectKey: 'DEMO', runs: crypto.randomUUID() }

it.each<[string, LiveScope, PlatformEvent, boolean]>([
  ['dashboard, a story', DASHBOARD, story('OPS', 1), true],
  ['dashboard, a project', DASHBOARD, project('OPS'), true],
  ['dashboard, a run', DASHBOARD, run, true],
  ['dashboard, a repository', DASHBOARD, repo, false],
  ['board, a story of the project', BOARD, story('DEMO', 1), true],
  ['board, the project', BOARD, project('DEMO'), true],
  ['board, another project', BOARD, story('OPS', 1), false],
  ['board, a run', BOARD, run, false],
  ['story, itself', STORY, story('DEMO', 4), true],
  ['story, another one', STORY, story('DEMO', 5), false],
  ['story, the same number elsewhere', STORY, story('OPS', 4), false],
  ['board, a step', BOARD, step, false],
  ['runs, a run', RUNS, run, true],
  ['runs, a step', RUNS, step, false],
  ['runs, a story', RUNS, story('DEMO', 1), false],
  ['runs, the project', RUNS, project('DEMO'), true],
  ['runs, a run elsewhere', { ...RUNS, projectKey: 'OPS' }, run, false],
  ['run, itself', RUN, run, true],
  ['benchmarks, one of them', { projectKey: 'DEMO', benchmark: 'all' }, benchmark, true],
  ['benchmarks, one elsewhere', { projectKey: 'OPS', benchmark: 'all' }, benchmark, false],
  ['benchmark, itself', { projectKey: 'DEMO', benchmark: benchmarkId }, benchmark, true],
  ['benchmark, another one', { projectKey: 'DEMO', benchmark: crypto.randomUUID() }, benchmark, false],
  ['benchmark, a story', { projectKey: 'DEMO', benchmark: benchmarkId }, story('DEMO', 1), false],
  ['board, a benchmark', BOARD, benchmark, false],
  ['runs, a benchmark', RUNS, benchmark, false],
  ['run, its step', RUN, step, true],
  ['run, a story', RUN, story('DEMO', 1), false],
  ['run, another one', OTHER_RUN, run, false],
  ['run, a step of another one', OTHER_RUN, step, false],
  ['memory, an item', MEMORY, memory, true],
  ['memory, an item elsewhere', { ...MEMORY, projectKey: 'OPS' }, memory, false],
  ['memory, a story', MEMORY, story('DEMO', 1), true],
  ['memory, a run', MEMORY, run, false],
  ['board, a memory item', BOARD, memory, false],
  ['code, the repository', CODE, repo, true],
  ['code, the project', CODE, project('DEMO'), true],
  ['code, a story', CODE, story('DEMO', 1), false],
  ['code, a repository elsewhere', { ...CODE, projectKey: 'OPS' }, repo, false],
  ['debug, a session', { projectKey: 'DEMO', debug: 'all' }, debug, true],
  ['debug, a session elsewhere', { projectKey: 'OPS', debug: 'all' }, debug, false],
  ['a session, itself', { projectKey: 'DEMO', debug: sessionId }, debug, true],
  ['a session, another one', { projectKey: 'DEMO', debug: crypto.randomUUID() }, debug, false],
  ['run with its sessions, a session', { ...RUN, debug: runId }, debug, true],
  ['run with its sessions, a step', { ...RUN, debug: runId }, step, true],
  ['run, a session', RUN, debug, false],
  ['board, a session', BOARD, debug, false],
  ['environments, a check', ENVIRONMENT, environment, true],
  ['environments, one elsewhere', { ...ENVIRONMENT, projectKey: 'OPS' }, environment, false],
  ['environments, CI', ENVIRONMENT, repo, true],
  ['environments, a run', ENVIRONMENT, run, false],
  ['board, a check', BOARD, environment, false],
  ['every repository, one of them', { repo: true }, repo, true],
  ['every repository, a story', { repo: true }, story('DEMO', 1), false],
  ['account, a change of it', { account: true }, { type: 'account.changed' }, true],
  ['account, a story', { account: true }, story('DEMO', 1), false],
  ['dashboard, the account', DASHBOARD, { type: 'account.changed' }, false],
  ['run, a new connection', RUN, { type: 'ready' }, true],
  ['story, a new connection', STORY, { type: 'ready' }, true],
])('%s: %#', (_, scope, event, expected) => {
  expect(concerns(scope, event)).toBe(expected)
})

class FakeSource {
  readyState = 1
  close = vi.fn()
  private readonly listeners = new Map<string, (event: unknown) => void>()
  addEventListener(name: string, listener: (event: unknown) => void) {
    this.listeners.set(name, listener)
  }
  send(data: string) {
    this.listeners.get('platform')!({ data })
  }
  fail(readyState: number) {
    this.readyState = readyState
    this.listeners.get('error')!({})
  }
}

function start() {
  const sources: FakeSource[] = []
  const refresh = vi.fn()
  const stop = listen(BOARD, refresh, () => {
    const source = new FakeSource()
    sources.push(source)
    return source as unknown as LiveSource
  })
  return { sources, refresh, stop }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('refreshes once for several changes at the same time', () => {
  const { sources, refresh } = start()
  for (const number of [1, 2, 3]) sources[0]!.send(JSON.stringify(story('DEMO', number)))
  expect(refresh).not.toHaveBeenCalled()
  vi.advanceTimersByTime(250)
  expect(refresh).toHaveBeenCalledOnce()
  sources[0]!.send(JSON.stringify(story('DEMO', 1)))
  vi.advanceTimersByTime(250)
  expect(refresh).toHaveBeenCalledTimes(2)
})

it('ignores what it does not know', () => {
  const { sources, refresh } = start()
  for (const data of ['', 'not json', '{"type":"new.thing"}']) sources[0]!.send(data)
  vi.runAllTimers()
  expect(refresh).not.toHaveBeenCalled()
})

it('leaves reconnecting to the browser, and refreshes when it is back', () => {
  const { sources, refresh } = start()
  sources[0]!.fail(0)
  vi.advanceTimersByTime(60_000)
  expect(sources).toHaveLength(1)
  sources[0]!.send('{"type":"ready"}')
  vi.advanceTimersByTime(250)
  expect(refresh).toHaveBeenCalledOnce()
})

it('opens a new connection when the browser gave up, and waits longer each time', () => {
  const { sources } = start()
  sources[0]!.fail(2)
  vi.advanceTimersByTime(1_000)
  expect(sources).toHaveLength(2)
  sources[1]!.fail(2)
  vi.advanceTimersByTime(1_000)
  expect(sources).toHaveLength(2)
  vi.advanceTimersByTime(1_000)
  expect(sources).toHaveLength(3)
  // An event means the connection works, so the next wait is short again.
  sources[2]!.send('{"type":"ready"}')
  sources[2]!.fail(2)
  vi.advanceTimersByTime(1_000)
  expect(sources).toHaveLength(4)
})

it('stops everything when the page is left', () => {
  const { sources, refresh, stop } = start()
  sources[0]!.send('{"type":"ready"}')
  sources[0]!.fail(2)
  stop()
  vi.runAllTimers()
  expect(sources[0]!.close).toHaveBeenCalledOnce()
  expect(sources).toHaveLength(1)
  expect(refresh).not.toHaveBeenCalled()
})
