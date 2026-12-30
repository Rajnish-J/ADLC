// The numbers of the scorecards, one function for each definition in docs/adr/0013-quality-measures-and-policies.md.
import {
  QUALITY_MEASURES,
  SCORECARD_RUNS_MIN,
  testsPassed,
  type Measured,
  type QualityMeasure,
  type RunStatus,
  type Score,
  type ScorecardGroup,
  type TestRun,
} from '@adlc/contracts'

/** What one agent did in a run, in one version, with one coding agent and model. */
export interface Work {
  agentSlug: string | null
  /** Stands for its instructions. */
  agentVersion: string | null
  harness: string | null
  model: string | null
  /** Null when the coding agent did not tell it for every step. */
  toolCalls: number | null
  tokens: number | null
}

export type RanTests = Pick<
  TestRun,
  'name' | 'passed' | 'failed' | 'skipped' | 'broken' | 'exitCode' | 'problem' | 'isPartial' | 'treeHash'
>

/** What the measures look at in a run that has ended. */
export interface RunFacts {
  id: string
  status: RunStatus
  workflowName: string
  harness: string | null
  model: string | null
  startedAt: Date | null
  finishedAt: Date
  /** How long it waited for people. */
  waitedMs: number
  /** It tries again an earlier run. */
  isRetry: boolean
  /** How often somebody tried this run again. */
  retries: number
  gatesPassed: number
  gatesFailed: number
  /** Those of the failed ones that were followed by more work. */
  gatesRedone: number
  /** Plans and results that a person said no to. */
  sentBack: number
  /** Whether a step was done more than once. */
  isRepeated: boolean
  /** Whether the tests passed on the code that was handed in last. Null when nobody knows. */
  testsGreen: boolean | null
  hasLostTests: boolean
  work: Work[]
  /** How many rules found something, by what they do then. Null when no rule was checked. */
  problems: Record<'note' | 'approval' | 'block', number> | null
}

/** Some of the runs, and which work in them is meant: that of one agent, or all of it. */
export interface Selection {
  runs: readonly RunFacts[]
  isMeant?: (work: Work) => boolean
}

const DECIDED: ReadonlySet<RunStatus> = new Set(['completed', 'failed'])
/** A person ended the others, or nobody began them, so they say nothing about an agent. */
export const isDecided = ({ status }: Pick<RunFacts, 'status'>): boolean => DECIDED.has(status)

/** Whether nothing was sent back, by a gate or by a person, and nothing was done twice. */
const isFirstTry = (run: RunFacts) =>
  run.status === 'completed' &&
  !run.isRetry &&
  run.retries === 0 &&
  run.gatesFailed === 0 &&
  run.sentBack === 0 &&
  !run.isRepeated

const sum = (numbers: readonly number[]) => numbers.reduce((all, one) => all + one, 0)

/** One that is not told makes the sum unknown, and not smaller. */
function total(run: RunFacts, what: 'toolCalls' | 'tokens', isMeant: (work: Work) => boolean): number | null {
  const told = run.work.filter(isMeant).map((work) => work[what])
  return told.length === 0 || told.includes(null) ? null : sum(told as number[])
}

/** What a run says about a measure. Null when it says nothing. */
export function valueOf(run: RunFacts, measure: QualityMeasure, isMeant: (work: Work) => boolean = () => true) {
  if (!isDecided(run)) return null
  switch (measure) {
    case 'finished':
      return Number(run.status === 'completed')
    case 'first_try':
      return Number(isFirstTry(run))
    case 'gates_passed': {
      const gates = run.gatesPassed + run.gatesFailed
      return gates === 0 ? null : run.gatesPassed / gates
    }
    case 'tests_green':
      return run.testsGreen === null ? null : Number(run.testsGreen)
    case 'rework':
      return run.sentBack + run.gatesRedone + run.retries
    case 'working_time':
      return run.startedAt && Math.max(0, run.finishedAt.getTime() - run.startedAt.getTime() - run.waitedMs)
    case 'tool_calls':
      return total(run, 'toolCalls', isMeant)
    case 'tokens':
      return total(run, 'tokens', isMeant)
    case 'policy_problems':
      return run.problems && sum(Object.values(run.problems))
  }
}

const MEDIANS: ReadonlySet<QualityMeasure> = new Set(['working_time', 'tool_calls', 'tokens'])
/** Every run says something about these, so without a value there are only too few runs. */
const ALWAYS_THERE: ReadonlySet<QualityMeasure> = new Set(['finished', 'first_try', 'rework'])

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

export function measure({ runs, isMeant }: Selection, what: QualityMeasure): Measured {
  const known = runs.flatMap((run) => {
    const value = valueOf(run, what, isMeant)
    return value === null ? [] : [{ run, value }]
  })
  if (known.length === 0 && runs.some(isDecided) && !ALWAYS_THERE.has(what)) return { kind: 'not_reported' }
  if (known.length < SCORECARD_RUNS_MIN) return { kind: 'too_few', runs: known.length }
  const values = known.map(({ value }) => value)
  if (MEDIANS.has(what)) return { kind: 'value', value: median(values), runs: known.length }
  if (what === 'gates_passed') {
    // A share of the gates, not of the runs.
    const passed = sum(known.map(({ run }) => run.gatesPassed))
    const failed = sum(known.map(({ run }) => run.gatesFailed))
    return { kind: 'value', value: passed / (passed + failed), runs: known.length }
  }
  return { kind: 'value', value: sum(values) / values.length, runs: known.length }
}

export function scoreOf(selection: Selection): Score {
  const { runs } = selection
  const ended = (status: RunStatus) => runs.filter((run) => run.status === status).length
  const decided = runs.filter(isDecided)
  const problems = (effect: 'note' | 'approval' | 'block') => sum(decided.map((run) => run.problems?.[effect] ?? 0))
  return {
    ended: {
      completed: ended('completed'),
      failed: ended('failed'),
      cancelled: ended('cancelled'),
      expired: ended('expired'),
    },
    measures: Object.fromEntries(QUALITY_MEASURES.map((what) => [what, measure(selection, what)])) as Score['measures'],
    runsWithLostTests: decided.filter(({ hasLostTests }) => hasLostTests).length,
    problems: { note: problems('note'), approval: problems('approval'), block: problems('block') },
  }
}

/** Which row a piece of work is in. */
const NAME_OF: Record<Exclude<ScorecardGroup, 'workflow'>, (work: Work, run: RunFacts) => string | null> = {
  harness: (work, run) => work.harness ?? run.harness,
  agent: (work) => work.agentSlug,
  // A coding agent that names no model used the one that the run asked for, as far as anybody knows.
  model: (work, run) => work.model ?? run.model,
}

/** The rows that a run is in: one for each that worked on it. */
export function namesOf(run: RunFacts, by: ScorecardGroup): (string | null)[] {
  if (by === 'workflow') return [run.workflowName]
  if (run.work.length === 0) return [by === 'agent' ? null : run[by]]
  return [...new Set(run.work.map((work) => NAME_OF[by](work, run)))]
}

/** The runs of one row, with only the work of that row. */
export function selectionOf(runs: readonly RunFacts[], by: ScorecardGroup, name: string | null): Selection {
  const found = runs.filter((run) => namesOf(run, by).includes(name))
  if (by === 'workflow') return { runs: found }
  const mine = new Set(found.flatMap((run) => run.work.filter((work) => NAME_OF[by](work, run) === name)))
  return { runs: found, isMeant: (work) => mine.has(work) }
}

/** The time of a run in which it waited for a person. Two questions at once are waited for once. */
export function waitedIn(
  events: readonly { type: string; stepId: string | null; at: Date }[],
  finishedAt: Date,
): number {
  let open: (string | null)[] = []
  let since = 0
  let waited = 0
  for (const { type, stepId, at } of events) {
    const others = open.filter((id) => id !== stepId)
    if (type === 'approval.requested') {
      if (open.length === 0) since = at.getTime()
      open = [...others, stepId]
    } else {
      if (open.length > 0 && others.length === 0) waited += at.getTime() - since
      open = others
    }
  }
  return Math.max(0, open.length > 0 ? waited + finishedAt.getTime() - since : waited)
}

/**
 * Whether the tests passed on the code that was handed in last. As `judge_tests` in the orchestrator, which decides it
 * for a gate. `ran` is in the order of time.
 */
export function testsGreenAt(ran: readonly RanTests[], treeHash: string | null): boolean | null {
  if (ran.length === 0 || treeHash === null) return null
  const current = ran.filter((run) => run.treeHash === treeHash)
  // The code changed after the last tests, unless nobody knows on which code they ran.
  if (current.length === 0) return ran.at(-1)!.treeHash === null ? null : false
  const latest = new Map<string, RanTests>()
  for (const run of current) {
    // That some of the files pass neither proves nor disproves anything about the others.
    if (!(run.isPartial && testsPassed(run))) latest.set(run.name, run)
  }
  return latest.size > 0 && [...latest.values()].every(testsPassed)
}

/** Whether fewer tests ran at the end than at the start, or more were skipped. */
export function lostTests(ran: readonly RanTests[]): boolean {
  const whole = ran.filter((run) => !run.isPartial && run.broken === 0 && run.problem === null)
  const first = new Map<string, RanTests>()
  const last = new Map<string, RanTests>()
  for (const run of whole) {
    if (!first.has(run.name)) first.set(run.name, run)
    last.set(run.name, run)
  }
  return [...first].some(([name, start]) => {
    const end = last.get(name)!
    return end.passed + end.failed < start.passed + start.failed || end.skipped > start.skipped
  })
}
