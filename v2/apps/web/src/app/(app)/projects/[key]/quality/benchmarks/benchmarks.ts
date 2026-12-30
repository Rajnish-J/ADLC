// The Benchmarks pages, without React: their addresses, the words for a result, and the form of a new one.
import {
  BENCHMARK_CHANCE_MAX,
  BENCHMARK_TRIES_DEFAULT,
  BENCHMARK_TRIES_MIN,
  benchmarkRuns,
  bestChance,
  CreateBenchmarkInputSchema,
  type BenchmarkChange,
  type BenchmarkComparison,
  type BenchmarkDetail,
  type BenchmarkResults,
  type BenchmarkStatus,
  type BenchmarkTry,
  type BenchmarkTryStatus,
  type CreateBenchmarkInput,
} from '@adlc/contracts'
import { counted, number, percent, time } from '../quality.ts'

// Addresses

export const benchmarksHref = (projectKey: string) => `/projects/${projectKey}/quality/benchmarks`
export const newBenchmarkHref = (projectKey: string) => `${benchmarksHref(projectKey)}/new`
export const benchmarkHref = (projectKey: string, id: string) => `${benchmarksHref(projectKey)}/${id}`
export const tasksPath = (projectKey: string) => `/projects/${projectKey}/quality/tasks` as const

// Words

export const STATUS_TEXT: Record<BenchmarkStatus, string> = {
  waiting: 'not started',
  running: 'running',
  stopped: 'stopped',
  finished: 'finished',
}

export const TRY_TEXT: Record<BenchmarkTryStatus, { label: string; help: string }> = {
  waiting: { label: 'waiting', help: 'It has not started yet.' },
  running: { label: 'running', help: 'It is at work.' },
  solved: { label: 'solved', help: 'The tests of the task passed.' },
  unsolved: { label: 'not solved', help: 'The tests of the task failed, or the run did.' },
  stopped_by_rule: {
    label: 'stopped by a rule',
    help: 'A rule of the project ended the run. It counts as not solved.',
  },
  broken: { label: 'broken', help: 'The try itself went wrong. It says nothing about the setup and does not count.' },
  skipped: { label: 'skipped', help: 'Somebody left it out. It does not count.' },
}

const CHANGE_TEXT: Record<BenchmarkChange['kind'], (name: string) => string> = {
  task_changed: (name) => `The task "${name}" was changed.`,
  task_archived: (name) => `The task "${name}" is not offered any more.`,
  workflow_changed: (name) => `The workflow of "${name}" was changed.`,
  workflow_deleted: (name) => `The workflow of "${name}" was deleted.`,
  agents_changed: (name) => `The instructions of the agents of "${name}" were changed.`,
}
export const changeText = ({ kind, name }: BenchmarkChange) => CHANGE_TEXT[kind](name)

type Cell = Pick<BenchmarkResults['cells'][number], 'solved' | 'counted'>
export const solvedText = ({ solved, counted: all }: Cell) => (all === 0 ? 'nothing yet' : `${solved} of ${all}`)

type Times = Pick<BenchmarkResults['cells'][number], 'medianMs' | 'shortestMs' | 'longestMs'>
/** The time of one try, or of several with how far they are apart. */
export function timeText({ medianMs, shortestMs, longestMs }: Times): string | null {
  if (medianMs === null) return null
  if (shortestMs === null || longestMs === null || shortestMs === longestMs) return time(medianMs)
  return `${time(medianMs)} (${time(shortestMs)} to ${time(longestMs)})`
}

export const isOver = ({ status }: Pick<BenchmarkTry, 'status'>) => status !== 'waiting' && status !== 'running'

// Conclusion

const chanceText = (chance: number) =>
  chance < 0.01 ? 'fewer than 1 in 100' : `about ${Math.round(chance * 100)} in 100`

/** What the comparison of two setups says, with the numbers behind it. */
export function pairText(detail: Pick<BenchmarkDetail, 'setups' | 'results'>, pair: BenchmarkComparison): string {
  const about = (id: string) => ({
    label: detail.setups.find((setup) => setup.id === id)!.label,
    ...detail.results.setups.find(({ setupId }) => setupId === id)!,
  })
  let [a, b] = pair.setupIds.map(about) as [ReturnType<typeof about>, ReturnType<typeof about>]
  if (pair.better === b.setupId) [a, b] = [b, a]
  const numbers = `${solvedText(a)} tries against ${solvedText(b)}`
  if (pair.kind === 'too_few') {
    return (
      `Nothing can be said about ${a.label} and ${b.label}: a task has fewer than ${BENCHMARK_TRIES_MIN} tries that ` +
      'count.'
    )
  }
  if (pair.kind === 'different') {
    return (
      `${a.label} solved more than ${b.label}: ${numbers}. Chance alone makes such a difference in ` +
      `${chanceText(pair.chance!)} benchmarks.`
    )
  }
  return (
    `It is not clear which of ${a.label} and ${b.label} is better: ${numbers}. Chance alone makes such a difference in ` +
    `${chanceText(pair.chance!)} benchmarks.`
  )
}

export interface Conclusion {
  /** Whether something was found out. */
  isClear: boolean
  /** What can be concluded. */
  text: string
  /** What cannot. */
  limit: string
}

/** What a benchmark says, in one sentence, and what it does not. */
export function conclusionOf(detail: BenchmarkDetail): Conclusion {
  const { benchmark, setups, results, tries } = detail
  const done = tries.filter(isOver).length
  const unclear = (text: string, limit: string): Conclusion => ({ isClear: false, text, limit })
  if (benchmark.status !== 'finished') {
    return unclear(
      done === 0
        ? 'There is no result yet.'
        : `${done} of ${tries.length} tries are done, so nothing can be concluded yet.`,
      'Who leads early often does not lead at the end. Wait until all tries are over.',
    )
  }
  const tasks = benchmark.tasks.length === 1 ? 'this one task' : `these ${benchmark.tasks.length} tasks`
  const onlyThese = `It is about ${tasks} of this repository. Other work can go another way.`
  if (setups.length === 1) {
    const [only] = results.setups
    return unclear(
      only!.counted === 0
        ? 'No try counts, so there is no result.'
        : `${setups[0]!.label} solved ${solvedText(only!)} tries.`,
      `Nothing was compared, because there is only one setup. ${onlyThese}`,
    )
  }
  const { comparisons } = results
  if (comparisons.every(({ kind }) => kind === 'too_few')) {
    return unclear(
      'Nothing can be concluded, because too few tries count.',
      `Each task needs ${BENCHMARK_TRIES_MIN} tries with each setup that count. A try that is broken or skipped can be done again below.`,
    )
  }
  const best = setups.find(({ id }) =>
    comparisons.filter(({ setupIds }) => setupIds.includes(id)).every(({ better }) => better === id),
  )
  if (best) {
    const others = setups.length === 2 ? setups.find(({ id }) => id !== best.id)!.label : 'every other setup'
    return { isClear: true, text: `${best.label} solves these tasks more often than ${others}.`, limit: onlyThese }
  }
  if (comparisons.some(({ kind }) => kind === 'different')) {
    return {
      isClear: true,
      text: 'No setup is the best of all, but some are better than others.',
      limit: `See each pair below. ${onlyThese}`,
    }
  }
  return unclear(
    'It cannot be said which setup is better. The difference can be chance.',
    'That does not mean that they are as good as each other. More tasks can make it clear.',
  )
}

// Export

export function benchmarkRows({ benchmark, setups, tries }: BenchmarkDetail): (string | number | null)[][] {
  const taskOf = (id: string) => benchmark.tasks.find((task) => task.id === id)!.title
  const setupOf = (id: string) => setups.find((setup) => setup.id === id)!.label
  return [
    ['Task', 'Setup', 'Try', 'Result', 'Reason', 'Working time (ms)', 'AI judge', 'What the AI judge said', 'Run'],
    ...tries.map((one) => [
      taskOf(one.taskId),
      setupOf(one.setupId),
      one.number,
      TRY_TEXT[one.status].label,
      one.reason,
      one.workingMs,
      one.judge && (one.judge.pass ? 'yes' : 'no'),
      one.judge?.reason ?? null,
      one.runId,
    ]),
  ]
}

// A new one

export interface SetupDraft {
  /** Only for the page. */
  key: number
  label: string
  harness: string
  workflowId: string
  model: string
}
export interface BenchmarkDraft {
  name: string
  taskIds: string[]
  setups: SetupDraft[]
  tries: number
  withJudge: boolean
}

export const STEPS = ['Tasks', 'Setups', 'Tries', 'Last look'] as const

export const emptyDraft = (workflowId: string): BenchmarkDraft => ({
  name: '',
  taskIds: [],
  setups: [
    { key: 1, label: '', harness: 'claude-code', workflowId, model: '' },
    { key: 2, label: '', harness: 'copilot', workflowId, model: '' },
  ],
  tries: BENCHMARK_TRIES_DEFAULT,
  withJudge: false,
})

export interface Names {
  harness: (id: string) => string
  workflow: (id: string) => string
}

/** The name of a setup: what the person wrote, or what makes it different from the others. */
export function setupLabels(setups: readonly SetupDraft[], names: Names): string[] {
  const differs = (what: 'harness' | 'workflowId' | 'model') => new Set(setups.map((setup) => setup[what])).size > 1
  return setups.map(({ label, harness, workflowId, model }) => {
    if (label.trim()) return label.trim()
    const parts = [
      names.harness(harness),
      ...(differs('workflowId') ? [names.workflow(workflowId)] : []),
      ...(differs('model') && model.trim() ? [model.trim()] : []),
    ]
    return parts.join(', ').slice(0, 100)
  })
}

/** What is still missing in a step. Null when the person can go on. */
export function stepProblem(step: number, draft: BenchmarkDraft, names: Names): string | null {
  if (step === 0) return draft.taskIds.length === 0 ? 'Choose at least one task.' : null
  if (step === 1) {
    if (draft.setups.some(({ workflowId }) => !workflowId)) return 'Choose a workflow for each setup.'
    const labels = setupLabels(draft.setups, names).map((label) => label.toLowerCase())
    return new Set(labels).size === labels.length
      ? null
      : 'Two setups are the same. Change one of them, or give each a name of its own.'
  }
  return step === 3 && !draft.name.trim() ? 'Give the benchmark a name.' : null
}

export function inputOf(draft: BenchmarkDraft, names: Names): CreateBenchmarkInput | null {
  const labels = setupLabels(draft.setups, names)
  const input = {
    ...draft,
    setups: draft.setups.map(({ harness, workflowId, model }, at) => ({
      label: labels[at]!,
      harness,
      workflowId,
      ...(model.trim() && { model: model.trim() }),
    })),
  }
  return CreateBenchmarkInputSchema.safeParse(input).data ?? null
}

export const runsOf = ({ taskIds, setups, tries }: BenchmarkDraft) =>
  benchmarkRuns(taskIds.length, setups.length, tries)

/** Why a benchmark like this could not say which setup is better, whatever comes out. Null when it could. */
export function weakness({ taskIds, setups, tries }: BenchmarkDraft): string | null {
  if (setups.length < 2) return 'With one setup nothing is compared. You see only how often it solves the tasks.'
  if (tries < BENCHMARK_TRIES_MIN) {
    return `With fewer than ${BENCHMARK_TRIES_MIN} tries for each task, nothing is concluded, because luck decides too much.`
  }
  // Each pair is a chance of its own to be wrong, so all of them together have to stay below the limit.
  const pairs = (setups.length * (setups.length - 1)) / 2
  if (bestChance(taskIds.length, tries) * pairs < BENCHMARK_CHANCE_MAX) return null
  return (
    'This is too small to tell the setups apart: even if one solved everything and the others nothing, it could be ' +
    'chance. Add tasks or tries.'
  )
}

export const shareText = (share: number | null) => (share === null ? null : percent(share))
export const spreadText = ({ worstTask, bestTask }: BenchmarkResults['setups'][number]): string | null =>
  worstTask === null || bestTask === null || worstTask === bestTask
    ? null
    : `${percent(worstTask)} on its worst task, ${percent(bestTask)} on its best`

export const leftOutText = ({ stoppedByRule, broken, skipped }: BenchmarkResults['setups'][number]): string | null => {
  const parts = [
    ...(stoppedByRule > 0 ? [`${number(stoppedByRule)} stopped by a rule`] : []),
    ...(broken > 0 ? [`${number(broken)} broken`] : []),
    ...(skipped > 0 ? [`${number(skipped)} skipped`] : []),
  ]
  return parts.length > 0 ? parts.join(', ') : null
}
export const triesText = (count: number) => counted(count, 'try', 'tries')

/** A project has copies of the templates, with the same names. The templates are only for a project without workflows. */
export function workflowsToChoose<T extends { projectId: string | null }>(workflows: T[]): T[] {
  const own = workflows.filter(({ projectId }) => projectId !== null)
  return own.length > 0 ? own : workflows
}
