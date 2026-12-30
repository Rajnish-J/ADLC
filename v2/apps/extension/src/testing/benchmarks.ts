// The benchmarks of a platform, with the rules of the real API: one try at a time, and a try is over only after its run.
import type {
  AddBenchmarkTaskInput,
  BenchmarkDetail,
  BenchmarkTaskContent,
  BenchmarkTry,
  FinishBenchmarkTryInput,
} from '@adlc/contracts'
import { PlatformError } from '../platform/client.js'
import { FakeRun, uuid } from './runs.js'

const TIME = '2026-12-01T08:00:00.000Z'
const refuse = (code: string, message = code) => new PlatformError('unexpected', message, code)
const NOTHING = { solved: 0, counted: 0, stoppedByRule: 0, broken: 0, skipped: 0, open: 0 }
const NO_TIMES = { medianMs: null, shortestMs: null, longestMs: null }

export class FakeBenchmark {
  readonly id = uuid(700)
  status: BenchmarkDetail['benchmark']['status'] = 'waiting'
  readonly tries: BenchmarkTry[]
  /** What the windows said about each try. */
  readonly results: FinishBenchmarkTryInput[] = []
  /** Why no run can start. */
  refusal: PlatformError | null = null
  withJudge = false
  readonly name = 'Which one'

  constructor(
    private readonly tasks: BenchmarkTaskContent[],
    private readonly setups: string[],
    tries = 1,
    private readonly runs: FakeRun[] = [],
  ) {
    const all = Array.from({ length: tries }, (_, number) =>
      tasks.flatMap((_, task) => setups.map((_, setup) => ({ number: number + 1, task, setup }))),
    ).flat()
    this.tries = all.map(({ number, task, setup }, at) => ({
      id: uuid(710 + at),
      taskId: uuid(730 + task),
      setupId: uuid(740 + setup),
      number,
      status: 'waiting',
      runId: null,
      reason: null,
      judge: null,
      workingMs: null,
      startedAt: null,
      finishedAt: null,
    }))
  }

  detail(): BenchmarkDetail {
    const { id, name, status, withJudge } = this
    const setups = this.setups.map((label, at) => ({
      id: uuid(740 + at),
      label,
      harness: 'claude-code',
      workflowId: uuid(4),
      workflowName: 'Fix',
      workflowVersion: 1,
      agentsHash: 'a',
      model: null,
    }))
    return {
      benchmark: {
        ...{ id, name, status, withJudge, tries: 1, createdAt: TIME, startedAt: null, finishedAt: null },
        tasks: this.tasks.map((task, at) => ({ id: uuid(730 + at), version: 1, ...task })),
      },
      setups,
      tries: this.tries,
      results: {
        cells: [],
        setups: setups.map(({ id }) => ({ setupId: id, ...NOTHING, ...NO_TIMES, worstTask: null, bestTask: null })),
        comparisons: [],
      },
      changes: [],
    }
  }

  /** What an endpoint of a benchmark answers. `rest` is its path below the benchmark. */
  answer(rest: string, body: object): object | undefined {
    const [, tryId, action] = /^\/tries\/([\w-]+)\/(start|finish|skip)$/.exec(rest) ?? []
    if (rest === '/start' || rest === '/stop') {
      if (this.status === 'finished') throw refuse('benchmark_finished')
      this.status = rest === '/start' ? 'running' : 'stopped'
    }
    const mine = this.tries.find(({ id }) => id === tryId)
    if (!action) return this.detail()
    if (!mine) return undefined
    const run = this.runs.find((one) => one.run.id === mine.runId)
    if (action === 'start') {
      if (this.refusal) throw this.refusal
      if (this.status !== 'running') throw refuse('benchmark_not_running')
      if (this.tries.some(({ status }) => status === 'running')) throw refuse('try_running')
      const at = this.tries.indexOf(mine)
      const { title, text } = this.tasks[Number.parseInt(mine.taskId.slice(-3), 16) - 730]!
      const made = new FakeRun([{ harness: 'claude-code', toolGroups: ['run'] }], {
        id: uuid(760 + at),
        purpose: 'benchmark',
        storyId: null,
        clientId: (body as { clientId: string }).clientId,
        prompt: `${title}\n\n${text}`,
      })
      this.runs.unshift(made)
      Object.assign(mine, { status: 'running', runId: made.run.id, startedAt: TIME })
      return { try: mine, run: made.run }
    }
    if (action === 'finish') {
      if (run?.run.status !== 'completed' && run?.run.status !== 'failed') throw refuse('run_active')
      const input = body as FinishBenchmarkTryInput
      this.results.push(input)
      const status = run.run.status === 'completed' && input.checks?.outcome === 'passed' ? 'solved' : 'unsolved'
      Object.assign(mine, { status, reason: input.checks?.reason ?? run.run.error, finishedAt: TIME })
    } else {
      if (mine.status !== 'waiting' && mine.status !== 'running') throw refuse('try_over')
      Object.assign(mine, { status: 'skipped', finishedAt: TIME })
      run?.end('cancelled')
    }
    if (this.tries.every(({ status }) => status !== 'waiting' && status !== 'running')) this.status = 'finished'
    return this.detail()
  }
}

/** A task that was saved. */
export const savedTask = ({ check, ...content }: AddBenchmarkTaskInput) => {
  void check
  return { id: uuid(790), ...content, version: 1, checkedAt: TIME, createdAt: TIME, updatedAt: TIME, archivedAt: null }
}
