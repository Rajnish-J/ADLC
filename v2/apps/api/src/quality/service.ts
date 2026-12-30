// Scorecards: how good the agents are on the work of the project. Only for those who lead it, and no answer names or
// counts a person (ADR 0013).
import {
  AGENT_VERSIONS_MAX,
  SCORECARD_RUNS_PAGE,
  type AgentVersions,
  type Me,
  type Scorecard,
  type ScorecardQuery,
  type ScoredRunList,
  type ScoredRunsQuery,
  type Trend,
  type TrendQuery,
} from '@adlc/contracts'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { factsOf } from './facts.js'
import {
  isDecided,
  measure,
  namesOf,
  scoreOf,
  selectionOf,
  valueOf,
  type RunFacts,
  type Selection,
} from './measures.js'

const DAY = 24 * 60 * 60 * 1000
/** How many days one point of a trend is, by the time span. */
const POINT_DAYS: Record<ScorecardQuery['days'], number> = { 7: 1, 30: 5, 90: 15, 365: 30 }

async function read(db: Db, me: Me, key: string, days: number): Promise<{ runs: RunFacts[]; from: Date; to: Date }> {
  const { actor, project } = await loadProjectAccess(db, me, key)
  assertCan(actor, 'quality.view')
  const to = new Date()
  const from = new Date(to.getTime() - days * DAY)
  return { runs: await factsOf(db, project.id, from, to), from, to }
}

export async function getScorecard(
  { db }: { db: Db },
  me: Me,
  key: string,
  { days, by }: ScorecardQuery,
): Promise<Scorecard> {
  const { runs } = await read(db, me, key, days)
  const names = [...new Set(runs.flatMap((run) => namesOf(run, by)))]
  const rows = names
    .map((name) => ({ name, selection: selectionOf(runs, by, name) }))
    .sort((a, b) => b.selection.runs.length - a.selection.runs.length || (a.name ?? '').localeCompare(b.name ?? ''))
    .map(({ name, selection }) => ({ name, ...scoreOf(selection) }))
  return { days, by, all: scoreOf({ runs }), rows }
}

/** One row, or all runs. */
const picked = (runs: RunFacts[], { by, of }: Pick<TrendQuery, 'by' | 'of'>): Selection =>
  of === undefined ? { runs } : selectionOf(runs, by, of || null)

export async function getTrend({ db }: { db: Db }, me: Me, key: string, query: TrendQuery): Promise<Trend> {
  const { runs, from, to } = await read(db, me, key, query.days)
  const selection = picked(runs, query)
  const points: Trend['points'] = []
  // Counted back from today, so that the newest point is a whole one.
  for (let end = to.getTime(); end > from.getTime(); end -= POINT_DAYS[query.days] * DAY) {
    const start = Math.max(from.getTime(), end - POINT_DAYS[query.days] * DAY)
    const isIn = ({ finishedAt }: RunFacts) => finishedAt.getTime() > start && finishedAt.getTime() <= end
    const measured = measure({ ...selection, runs: selection.runs.filter(isIn) }, query.measure)
    points.unshift({ from: new Date(start).toISOString(), to: new Date(end).toISOString(), measured })
  }
  return { measure: query.measure, points }
}

/** The runs behind a number, so that anybody can look whether it is right. */
export async function getScoredRuns(
  { db }: { db: Db },
  me: Me,
  key: string,
  { version, page, ...query }: ScoredRunsQuery,
): Promise<ScoredRunList> {
  const { runs } = await read(db, me, key, query.days)
  const selection = version === undefined ? picked(runs, query) : withVersion(runs, query.of ?? '', version || null)
  const decided = selection.runs.filter(isDecided)
  const counted = decided.flatMap((run) => {
    const value = valueOf(run, query.measure, selection.isMeant)
    return value === null ? [] : [{ run, value }]
  })
  const first = (page - 1) * SCORECARD_RUNS_PAGE
  return {
    measure: query.measure,
    runs: counted.slice(first, first + SCORECARD_RUNS_PAGE).map(({ run, value }) => ({
      id: run.id,
      workflowName: run.workflowName,
      status: run.status,
      finishedAt: run.finishedAt.toISOString(),
      value,
    })),
    total: counted.length,
    withoutData: decided.length - counted.length,
  }
}

/** The runs in which an agent worked with these instructions, and only that work. */
function withVersion(runs: readonly RunFacts[], agentSlug: string, version: string | null): Selection {
  const isMeant = (work: RunFacts['work'][number]) => work.agentSlug === agentSlug && work.agentVersion === version
  return { runs: runs.filter(({ work }) => work.some(isMeant)), isMeant }
}

/** Before and after the instructions of an agent changed. */
export async function getAgentVersions(
  { db }: { db: Db },
  me: Me,
  key: string,
  agentSlug: string,
  { days }: Pick<ScorecardQuery, 'days'>,
): Promise<AgentVersions> {
  const { runs } = await read(db, me, key, days)
  // The runs come with the newest first, and so do the versions.
  const versions = new Set(
    runs.flatMap(({ work }) => work.filter((one) => one.agentSlug === agentSlug).map((one) => one.agentVersion)),
  )
  return {
    agentSlug,
    versions: [...versions].slice(0, AGENT_VERSIONS_MAX).map((version) => {
      const selection = withVersion(runs, agentSlug, version)
      return {
        version,
        from: selection.runs.at(-1)!.finishedAt.toISOString(),
        to: selection.runs[0]!.finishedAt.toISOString(),
        ...scoreOf(selection),
      }
    }),
  }
}
