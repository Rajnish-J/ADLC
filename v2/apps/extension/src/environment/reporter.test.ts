import type { ReportCheckInput, ReportEnvironmentInput, StillRunningInput } from '@adlc/contracts'
import { beforeEach, expect, it, vi } from 'vitest'
import type { EnvironmentState, LastCheck } from './desk.js'
import { EnvironmentReporter, type ReporterClient } from './reporter.js'

const COMPUTER = { key: '3f0f3c58-6a3c-4e0b-9d5c-0a4d1a6f6f01', name: 'laptop', platform: 'linux' as const }
const RUN = { runId: '3f0f3c58-6a3c-4e0b-9d5c-0a4d1a6f6f02', projectKey: 'DEMO' }
const state = (more: object = {}) =>
  ({
    id: 'env-1',
    runId: null,
    folderName: 'shop',
    status: 'starting',
    services: [],
    ...more,
  }) as unknown as EnvironmentState
const check = (name = 'SHOP_KEY'): LastCheck => ({
  items: [{ kind: 'variable', name, status: 'ok', detail: null, fix: null }],
  checkedAt: new Date().toISOString(),
  folderName: 'shop',
})

let sent: { checks: ReportCheckInput[]; states: [string, string, ReportEnvironmentInput][]; ids: StillRunningInput[] }
let desk: {
  state: EnvironmentState | null
  lastCheck: LastCheck | null
  onChange: (l: () => void) => void
  stillRunning: () => Promise<string[]>
}
let changed: () => void
let run: typeof RUN | null
let project: string | null
let isAway: boolean
let reporter: EnvironmentReporter
const connect = () => reporter.update({ status: 'connected' } as never)

beforeEach(() => {
  sent = { checks: [], states: [], ids: [] }
  run = RUN
  project = 'OTHER'
  isAway = false
  desk = {
    state: null,
    lastCheck: null,
    onChange: (listener) => void (changed = listener),
    stillRunning: async () => ['env-0'],
  }
  const client = {
    reportCheck: async (_key: string, input: ReportCheckInput) => void sent.checks.push(input),
    reportEnvironment: async (key: string, id: string, input: ReportEnvironmentInput) =>
      void sent.states.push([key, id, input]),
    reportStillRunning: async (input: StillRunningInput) => void sent.ids.push(input),
  } as unknown as ReporterClient
  reporter = new EnvironmentReporter({
    call: async (work) => {
      if (isAway) throw new Error('away')
      return work(client)
    },
    desk: desk as never,
    computer: () => COMPUTER,
    clientId: () => 'window-1234',
    activeRun: () => run,
    project: async () => project,
  })
})

it('says what still runs when it is connected, and tells nothing before', async () => {
  desk.state = state()
  changed()
  expect(sent.states).toEqual([])
  connect()
  await vi.waitFor(() => expect(sent.states).toHaveLength(1))
  expect(sent.ids).toEqual([{ computer: COMPUTER, ids: ['env-0'] }])
})

it('tells a check of a run once, and again only when something else came out', async () => {
  const first = check()
  await Promise.all([reporter.checked(first), reporter.checked(first)])
  await reporter.checked(check())
  expect(sent.checks).toEqual([expect.objectContaining({ run: { id: RUN.runId, clientId: 'window-1234' } })])
  await reporter.checked(check('OTHER_KEY'))
  expect(sent.checks).toHaveLength(2)
})

it('can tell a check again that did not arrive', async () => {
  const one = check()
  isAway = true
  await expect(reporter.checked(one)).rejects.toThrow('away')
  isAway = false
  await reporter.checked(one)
  expect(sent.checks).toHaveLength(1)
})

it('keeps the project of an environment when its run is over', async () => {
  connect()
  desk.state = state()
  changed()
  await vi.waitFor(() => expect(sent.states).toHaveLength(1))
  run = null
  desk.state = state({ status: 'stopped' })
  changed()
  changed()
  await vi.waitFor(() => expect(sent.states).toHaveLength(2))
  expect(sent.states.map(([key, id, { status }]) => [key, id, status])).toEqual([
    ['DEMO', 'env-1', 'starting'],
    ['DEMO', 'env-1', 'stopped'],
  ])
})

it('tells nothing when the project is not known', async () => {
  run = null
  project = null
  await reporter.checked(check())
  expect(sent.checks).toEqual([])
})
