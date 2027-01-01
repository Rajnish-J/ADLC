// The Scorecards pages, without React: their addresses, and the words for each measure. The definitions are in
// docs/adr/0013-quality-measures-and-policies.md.
import {
  QUALITY_MEASURES,
  QualityMeasureSchema,
  SCORECARD_DAYS,
  SCORECARD_DAYS_DEFAULT,
  SCORECARD_RUNS_MIN,
  ScorecardGroupSchema,
  ScorecardQuerySchema,
  ScoredRunsQuerySchema,
  type Measured,
  type QualityMeasure,
  type Score,
  type Scorecard,
  type ScorecardGroup,
  type ScorecardQuery,
  type ScoredRun,
  type Trend,
} from '@adlc/contracts'
import type { Choice } from '../../../../../components/ChoiceSelect.tsx'
import { day, duration, words } from '../../../../../lib/format.ts'
import { queryOf } from '../../../../../lib/forms.ts'
import { harnessName } from '../../../../../lib/harnesses.ts'

export type Search = Record<string, string | string[] | undefined>

export const number = (value: number) => value.toLocaleString('en-US')
export const counted = (count: number, one: string, many = `${one}s`) => `${number(count)} ${count === 1 ? one : many}`
export const percent = (share: number) => `${Math.round(share * 100)}%`
/** Milliseconds, such as 1 h 5 min. */
export const time = (ms: number) => duration(new Date(0).toISOString(), new Date(ms).toISOString())

// Measures

interface MeasureAbout {
  label: string
  unit: 'share' | 'time' | 'count'
  /** One value stands for all runs of a row in one of these ways. */
  of: 'share' | 'median' | 'average'
  /** What it means, and how it is counted. */
  help: string
  /** Why a run can have nothing to say about it. */
  missing: string | null
}

export const MEASURES: Record<QualityMeasure, MeasureAbout> = {
  finished: {
    label: 'Finished',
    unit: 'share',
    of: 'share',
    help:
      'The share of runs that came to the end of their workflow and did not fail. Runs that somebody cancelled, or that ' +
      'nobody took up, say nothing about an agent and are not in it.',
    missing: null,
  },
  first_try: {
    label: 'Finished at first try',
    unit: 'share',
    of: 'share',
    help:
      'The share of runs in which nothing was sent back: no gate and no person said no, no step was done twice, and ' +
      'nobody had to try the run again.',
    missing: null,
  },
  gates_passed: {
    label: 'Gates passed',
    unit: 'share',
    of: 'share',
    help: 'The share of quality gates that let the work through. A run that went through a gate twice has two of them.',
    missing: 'A run without a quality gate is not in it.',
  },
  tests_green: {
    label: 'Tests green at the end',
    unit: 'share',
    of: 'share',
    help:
      'The share of runs whose last tests passed, on the code that was handed in last. Tests that were removed or ' +
      'skipped on the way do not make it worse, so they are named beside it.',
    missing: 'A run in which no tests ran is not in it.',
  },
  rework: {
    label: 'Rework',
    unit: 'count',
    of: 'average',
    help:
      'How often work came back in a run, on average: plans and results that a person sent back, gates that said no and ' +
      'were followed by more work, and new tries of the whole run.',
    missing: null,
  },
  working_time: {
    label: 'Working time',
    unit: 'time',
    of: 'median',
    help:
      'How long a run took, without the time it waited for a person. Half of the runs were faster. A big story takes ' +
      'longer than a small one, so compare runs of the same kind.',
    missing: 'A run whose start is not known is not in it.',
  },
  tool_calls: {
    label: 'Tool calls',
    unit: 'count',
    of: 'median',
    help: 'How often the agent read, searched, edited or ran something in a run. Half of the runs had fewer.',
    missing: 'Only Claude Code and ADLC tell it. A run in which one step does not tell it is not in it.',
  },
  tokens: {
    label: 'Tokens',
    unit: 'count',
    of: 'median',
    help: 'How much text the model read and wrote in a run. Half of the runs had less.',
    missing: 'Most coding agents do not tell it. That is not the same as zero.',
  },
  policy_problems: {
    label: 'Rule problems',
    unit: 'count',
    of: 'average',
    help: 'How many rules found something in a run, on average. What somebody made an exception for is not in it.',
    missing: 'A run from before the rules were checked is not in it.',
  },
}

/** A value of a run, or of many. */
export function valueText(measure: QualityMeasure, value: number): string {
  const { unit, of } = MEASURES[measure]
  if (unit === 'share') return percent(value)
  if (unit === 'time') return time(value)
  return of === 'average' ? value.toFixed(1) : number(Math.round(value))
}

export const tooFewText = (runs: number) =>
  runs === 0
    ? 'No runs with data for it yet.'
    : `Only ${counted(runs, 'run')} with data. A number needs ${SCORECARD_RUNS_MIN}.`

export const NOT_REPORTED = 'The runs here do not say it. That is not the same as zero.'

/** What a run adds to a number. A share of a run is mostly yes or no. */
export function runValueText(measure: QualityMeasure, { value }: Pick<ScoredRun, 'value'>): string {
  const { unit } = MEASURES[measure]
  if (unit !== 'share') return unit === 'time' ? time(value) : number(value)
  return value === 1 ? 'yes' : value === 0 ? 'no' : percent(value)
}

/** What stands beside the number, because the number alone would hide it. */
export function besideMeasure(measure: QualityMeasure, { runsWithLostTests, problems }: Score): string | null {
  if (measure === 'tests_green' && runsWithLostTests > 0) {
    return `${counted(runsWithLostTests, 'run')} ended with fewer or more skipped tests`
  }
  if (measure !== 'policy_problems') return null
  const { block, approval, note } = problems
  const parts = [
    ...(block > 0 ? [`${number(block)} stopped`] : []),
    ...(approval > 0 ? [`${number(approval)} had to be approved`] : []),
    ...(note > 0 ? [counted(note, 'note')] : []),
  ]
  return parts.length > 0 ? parts.join(', ') : null
}

/** How the runs of a row ended. Those that say nothing about an agent stand apart. */
export function endedText({ completed, failed, cancelled, expired }: Score['ended']): {
  counted: string
  apart: string | null
} {
  const apart = [
    ...(cancelled > 0 ? [`${number(cancelled)} cancelled`] : []),
    ...(expired > 0 ? [`${number(expired)} never taken up`] : []),
  ]
  return {
    counted: `${number(completed)} finished, ${number(failed)} failed`,
    apart: apart.length > 0 ? `Not counted: ${apart.join(', ')}` : null,
  }
}

// Rows

export const GROUPS: Record<ScorecardGroup, { label: string; unknown: string }> = {
  harness: { label: 'Coding agents', unknown: 'Coding agent not known' },
  agent: { label: 'Agents', unknown: 'Agent not known' },
  workflow: { label: 'Workflows', unknown: 'Workflow not known' },
  model: { label: 'Models', unknown: 'Model not reported' },
}
export const GROUP_CHOICES: Choice<ScorecardGroup>[] = ScorecardGroupSchema.options.map((value) => ({
  value,
  label: GROUPS[value].label,
}))

const DAYS_TEXT: Record<ScorecardQuery['days'], string> = {
  7: 'Last 7 days',
  30: 'Last 30 days',
  90: 'Last 90 days',
  365: 'Last year',
}
export const daysText = (days: number) => DAYS_TEXT[days as ScorecardQuery['days']] ?? `Last ${days} days`
export const DAYS_CHOICES: Choice[] = SCORECARD_DAYS.map((days) => ({ value: String(days), label: DAYS_TEXT[days] }))

/** An empty name is the row whose name is not known. */
export const rowName = (by: ScorecardGroup, name: string | null) =>
  !name ? GROUPS[by].unknown : by === 'harness' ? harnessName(name) : name

/** What a number is about, in the title of its page. */
export const aboutOf = (by: ScorecardGroup, of: string | null) => (of === null ? 'All runs' : rowName(by, of))

// Addresses

/** What the address asks for. What the API would refuse counts as not asked for. */
export function scorecardQueryOf(search: Search): ScorecardQuery {
  const { days, by } = ScorecardQuerySchema.shape
  return {
    days: days.safeParse(search.days).data ?? SCORECARD_DAYS_DEFAULT,
    by: by.safeParse(search.by).data ?? 'harness',
  }
}

export interface MeasureFilter extends ScorecardQuery {
  /** Null for all runs. */
  of: string | null
  /** The instructions of an agent. Null for all of them. */
  version: string | null
  page: number
}
export function measureFilterOf(search: Search): MeasureFilter {
  const { of, version, page } = ScoredRunsQuerySchema.shape
  return {
    ...scorecardQueryOf(search),
    of: of.safeParse(search.of).data ?? null,
    version: version.safeParse(search.version).data ?? null,
    page: page.safeParse(search.page).data ?? 1,
  }
}
export const measureOf = (segment: string): QualityMeasure | null =>
  QualityMeasureSchema.safeParse(segment.replaceAll('-', '_')).data ?? null

const base = (projectKey: string) => `/projects/${projectKey}/quality`
/** What is as usual is left out, so that addresses stay short. */
const usual = ({ days, by }: Partial<ScorecardQuery>) => ({
  days: days === SCORECARD_DAYS_DEFAULT ? null : (days ?? null),
  by: by === 'harness' ? null : (by ?? null),
})

export const scorecardsHref = (projectKey: string, query: Partial<ScorecardQuery> = {}) =>
  `${base(projectKey)}/scorecards${queryOf(usual(query))}`

export const measureHref = (
  projectKey: string,
  measure: QualityMeasure,
  { of = null, version = null, page = 1, ...query }: Partial<MeasureFilter> = {},
) =>
  `${base(projectKey)}/scorecards/${measure.replaceAll('_', '-')}` +
  queryOf({ ...usual(query), of, version, page: page === 1 ? null : page })

export const scorecardPath = (projectKey: string, { days, by }: ScorecardQuery) =>
  `${base(projectKey)}/scorecard${queryOf({ days, by })}` as `/${string}`
export const trendPath = (projectKey: string, measure: QualityMeasure, { days, by, of }: MeasureFilter) =>
  `${base(projectKey)}/scorecard/trend${queryOf({ days, by, of, measure })}` as `/${string}`
export const runsPath = (projectKey: string, measure: QualityMeasure, { days, by, of, version, page }: MeasureFilter) =>
  `${base(projectKey)}/scorecard/runs${queryOf({ days, by, of, version, page, measure })}` as `/${string}`
export const versionsPath = (projectKey: string, agentSlug: string, days: number) =>
  `${base(projectKey)}/scorecard/agents/${encodeURIComponent(agentSlug)}${queryOf({ days })}` as `/${string}`

// Trend

export const pointText = (measure: QualityMeasure, measured: Measured) =>
  measured.kind === 'value'
    ? valueText(measure, measured.value)
    : measured.kind === 'too_few'
      ? 'Too few runs'
      : 'Not reported'

export const spanText = ({ from, to }: { from: string; to: string }) =>
  day(from) === day(to) ? day(to) : `${day(from)} to ${day(to)}`

/** Round numbers from zero to at least the largest value, for the axis. */
export function ticksFor(measure: QualityMeasure, values: readonly number[]): number[] {
  const { unit } = MEASURES[measure]
  if (unit === 'share') return [0, 0.25, 0.5, 0.75, 1]
  const highest = Math.max(0, ...values)
  // Time reads best in whole minutes and hours.
  const steps =
    unit === 'time' ? [1, 2, 5, 10, 15, 30, 60, 120, 240, 480, 1_440].map((minutes) => minutes * 60_000) : null
  let step = steps?.find((one) => one * 4 >= highest)
  if (!step) {
    const power = 10 ** Math.floor(Math.log10(highest / 4 || 1))
    step = [1, 2, 2.5, 5, 10].map((one) => one * power).find((one) => one * 4 >= highest)!
  }
  const count = Math.max(1, Math.ceil(highest / step))
  return Array.from({ length: count + 1 }, (_, at) => at * step)
}

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
export function tickText(measure: QualityMeasure, tick: number): string {
  const { unit } = MEASURES[measure]
  if (unit === 'share') return percent(tick)
  if (unit === 'count') return compact.format(tick)
  const minutes = Math.round(tick / 60_000)
  return minutes === 0 ? '0' : minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`
}

// Export

/** A number that is not there says why, and is never a zero. */
const measuredCells = (measured: Measured): (string | number)[] =>
  measured.kind === 'value'
    ? [measured.value, measured.runs]
    : [words(measured.kind), measured.kind === 'too_few' ? measured.runs : 0]

export function scorecardRows({ by, all, rows }: Scorecard): (string | number | null)[][] {
  const shown = [{ name: 'All runs', ...all }, ...rows.map((row) => ({ ...row, name: rowName(by, row.name) }))]
  return [
    [
      GROUPS[by].label,
      'Finished runs',
      'Failed runs',
      'Cancelled runs',
      'Never taken up',
      ...QUALITY_MEASURES.flatMap((measure) => {
        const { label, unit, of } = MEASURES[measure]
        const how = unit === 'time' ? 'median, ms' : unit === 'share' ? 'share' : of
        return [`${label} (${how})`, `${label}: runs with data`]
      }),
      'Runs with fewer or more skipped tests',
    ],
    ...shown.map(({ name, ended, measures, runsWithLostTests }) => [
      name,
      ended.completed,
      ended.failed,
      ended.cancelled,
      ended.expired,
      ...QUALITY_MEASURES.flatMap((measure) => measuredCells(measures[measure])),
      runsWithLostTests,
    ]),
  ]
}

export const trendRows = ({ measure, points }: Trend): (string | number | null)[][] => [
  ['From', 'To', MEASURES[measure].label, 'Runs with data'],
  ...points.map(({ from, to, measured }) => [day(from), day(to), ...measuredCells(measured)]),
]
