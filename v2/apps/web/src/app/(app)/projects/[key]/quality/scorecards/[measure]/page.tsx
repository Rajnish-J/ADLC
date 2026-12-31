import { AgentVersionsSchema, ScorecardSchema, ScoredRunListSchema, TrendSchema } from '@adlc/contracts'
import Link from 'next/link.js'
import { notFound } from 'next/navigation'
import { getFromApi } from '../../../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../../../server/auth/getMe.ts'
import { projectMetadata, projectPath } from '../../../openProject.ts'
import { CsvButton } from '../../CsvButton.tsx'
import { openQuality } from '../../openQuality.ts'
import {
  measureFilterOf,
  measureHref,
  measureOf,
  rowName,
  runsPath,
  scorecardPath,
  scorecardsHref,
  trendPath,
  trendRows,
  versionsPath,
  type Search,
} from '../../quality.ts'
import { QualityView } from '../../QualityView.tsx'
import { ScorecardFilters } from '../ScorecardFilters.tsx'
import { MeasureView } from './MeasureView.tsx'

export const generateMetadata = projectMetadata('scorecards')

interface MeasurePageProps {
  params: Promise<{ key: string; measure: string }>
  searchParams: Promise<Search>
}

export default async function MeasurePage({ params, searchParams }: MeasurePageProps) {
  const segment = (await params).measure
  const measure = measureOf(segment)
  if (!measure) notFound()
  const path = await projectPath(params, `/quality/scorecards/${segment}`)
  const { project, actor } = await openQuality(await getMe(path), path)
  const { key } = project
  const filter = measureFilterOf(await searchParams)
  const returnTo = measureHref(key, measure, filter)
  const isAgent = filter.by === 'agent' && !!filter.of
  const [card, trend, runs, versions] = await Promise.all([
    getFromApi(scorecardPath(key, filter), returnTo),
    getFromApi(trendPath(key, measure, filter), returnTo),
    getFromApi(runsPath(key, measure, filter), returnTo),
    isAgent ? getFromApi(versionsPath(key, filter.of!, filter.days), returnTo) : null,
  ])
  const { all, rows } = ScorecardSchema.parse(card)
  const names = [...new Set([...rows.map(({ name }) => name ?? ''), ...(filter.of === null ? [] : [filter.of])])]
  const parsed = TrendSchema.parse(trend)
  return (
    <QualityView project={project} actor={actor} part="Scorecards">
      <p className="text-sm">
        <Link href={scorecardsHref(key, filter)} className="underline underline-offset-4 hover:no-underline">
          Back to the scorecard
        </Link>
      </p>
      <ScorecardFilters
        projectKey={key}
        query={filter}
        of={{
          measure,
          value: filter.of,
          choices: [
            { value: null, label: 'All runs' },
            ...names.map((name) => ({ value: name, label: rowName(filter.by, name) })),
          ],
        }}
      >
        <CsvButton name={`${key}-${segment}-${filter.days}-days`} rows={trendRows(parsed)} />
      </ScorecardFilters>
      <MeasureView
        projectKey={key}
        measure={measure}
        filter={filter}
        score={filter.of === null ? all : (rows.find(({ name }) => (name ?? '') === filter.of) ?? null)}
        trend={parsed}
        runs={ScoredRunListSchema.parse(runs)}
        versions={versions ? AgentVersionsSchema.parse(versions) : null}
      />
    </QualityView>
  )
}
