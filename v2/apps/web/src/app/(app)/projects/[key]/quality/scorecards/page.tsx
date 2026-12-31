import { SCORECARD_RUNS_MIN, ScorecardSchema } from '@adlc/contracts'
import { Gauge } from 'lucide-react'
import { EmptyState } from '../../../../../../components/EmptyState.tsx'
import { LiveRefresh } from '../../../../../../components/LiveRefresh.tsx'
import { getFromApi } from '../../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../../server/auth/getMe.ts'
import { projectMetadata, projectPath, type ProjectPageProps } from '../../openProject.ts'
import { CsvButton } from '../CsvButton.tsx'
import { openQuality } from '../openQuality.ts'
import { scorecardPath, scorecardQueryOf, scorecardRows, scorecardsHref, type Search } from '../quality.ts'
import { QualityView } from '../QualityView.tsx'
import { ScorecardFilters } from './ScorecardFilters.tsx'
import { ScorecardTable } from './ScorecardTable.tsx'

export const generateMetadata = projectMetadata('scorecards')

export default async function ScorecardsPage(props: ProjectPageProps & { searchParams: Promise<Search> }) {
  const path = await projectPath(props.params, '/quality/scorecards')
  const { project, actor } = await openQuality(await getMe(path), path)
  const query = scorecardQueryOf(await props.searchParams)
  const { key } = project
  const scorecard = ScorecardSchema.parse(await getFromApi(scorecardPath(key, query), scorecardsHref(key, query)))
  return (
    <QualityView project={project} actor={actor} part="Scorecards">
      <LiveRefresh projectKey={key} runs="all" />
      <ScorecardFilters projectKey={key} query={query}>
        {scorecard.rows.length > 0 && (
          <CsvButton name={`${key}-scorecard-${query.by}-${query.days}-days`} rows={scorecardRows(scorecard)} />
        )}
      </ScorecardFilters>
      {scorecard.rows.length === 0 ? (
        <EmptyState icon={Gauge} title="No run has ended in this time">
          Scorecards count the runs of this project that have ended. After {SCORECARD_RUNS_MIN} of them, the first
          numbers are here.
        </EmptyState>
      ) : (
        <>
          <ScorecardTable projectKey={key} query={query} scorecard={scorecard} />
          <p className="max-w-3xl text-xs text-muted-foreground">
            Select a number to see how it changed, and the runs behind it. Runs of benchmarks are not in it. The numbers
            are about agents and never about people: a run where several agents worked counts for each of them.
          </p>
        </>
      )}
    </QualityView>
  )
}
