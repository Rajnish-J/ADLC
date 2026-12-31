// One number of the scorecards: what it means, how it changed, and the runs behind it.
import {
  SCORECARD_RUNS_PAGE,
  type AgentVersions,
  type QualityMeasure,
  type Score,
  type ScoredRunList,
  type Trend,
} from '@adlc/contracts'
import Link from 'next/link.js'
import { Row, RowList } from '../../../../../../../components/RowList.tsx'
import { RunStatusBadge } from '../../../../../../../components/RunChips.tsx'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../../../../../../components/ui/table.tsx'
import { day, minute } from '../../../../../../../lib/format.ts'
import { recordingHref } from '../../../recordings/recordings.ts'
import { Part } from '../../../stories/[number]/Part.tsx'
import { MeasuredValue } from '../../MeasuredValue.tsx'
import {
  aboutOf,
  besideMeasure,
  counted,
  daysText,
  measureHref,
  MEASURES,
  number,
  pointText,
  runValueText,
  spanText,
  type MeasureFilter,
} from '../../quality.ts'
import { TrendChart } from '../TrendChart.tsx'

const LINK = 'underline underline-offset-4 hover:no-underline'

interface MeasureViewProps {
  projectKey: string
  measure: QualityMeasure
  filter: MeasureFilter
  /** Null when the runs of this time have none. */
  score: Score | null
  trend: Trend
  runs: ScoredRunList
  /** Only for one agent. */
  versions: AgentVersions | null
}

export function MeasureView({ projectKey, measure, filter, score, trend, runs, versions }: MeasureViewProps) {
  const { label, help, missing } = MEASURES[measure]
  const beside = score && besideMeasure(measure, score)
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h3 className="text-lg font-semibold tracking-tight break-words">
          {label}: {aboutOf(filter.by, filter.of)}
        </h3>
        {score && <MeasuredValue measure={measure} measured={score.measures[measure]} />}
        {beside && <p className="text-sm text-amber-700 dark:text-amber-300">{beside}.</p>}
        <p className="max-w-3xl text-sm text-muted-foreground">
          {help} {missing}
        </p>
      </div>
      <Part title="How it changed" count={daysText(filter.days)}>
        <TrendChart trend={trend} />
        <details>
          <summary className="cursor-pointer text-sm">The same as a table</summary>
          <div className="mt-2 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Runs that ended</TableHead>
                  <TableHead>{label}</TableHead>
                  <TableHead>Runs with data</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {trend.points.map((point) => (
                  <TableRow key={point.from}>
                    <TableCell className="tabular-nums">{spanText(point)}</TableCell>
                    <TableCell className="tabular-nums">{pointText(measure, point.measured)}</TableCell>
                    <TableCell className="tabular-nums">
                      {point.measured.kind === 'not_reported' ? 0 : point.measured.runs}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </details>
      </Part>
      {versions && versions.versions.length > 0 && (
        <Versions projectKey={projectKey} measure={measure} filter={filter} versions={versions} />
      )}
      <Runs projectKey={projectKey} measure={measure} filter={filter} list={runs} />
    </div>
  )
}

function Versions(props: Pick<MeasureViewProps, 'projectKey' | 'measure' | 'filter'> & { versions: AgentVersions }) {
  const { projectKey, measure, filter, versions } = props
  return (
    <Part title="Before and after its instructions changed">
      {versions.versions.length === 1 ? (
        <p className="text-sm text-muted-foreground">Its instructions did not change in this time.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Instructions</TableHead>
                <TableHead>Used</TableHead>
                <TableHead>{MEASURES[measure].label}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {versions.versions.map(({ version, from, to, measures }, at) => {
                const isPicked = filter.version === (version ?? '')
                return (
                  <TableRow key={version}>
                    <TableCell>
                      <Link
                        href={measureHref(projectKey, measure, {
                          ...filter,
                          version: isPicked ? null : (version ?? ''),
                          page: 1,
                        })}
                        scroll={false}
                        aria-current={isPicked ? 'true' : undefined}
                        className={LINK}
                      >
                        {version === null ? 'Not kept' : at === 0 ? 'Now' : `Before, ${version.slice(0, 7)}`}
                      </Link>
                      {isPicked && <span className="text-xs text-muted-foreground"> (its runs are below)</span>}
                    </TableCell>
                    <TableCell className="tabular-nums">{spanText({ from, to })}</TableCell>
                    <TableCell>
                      <MeasuredValue measure={measure} measured={measures[measure]} />
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </Part>
  )
}

function Runs(props: Pick<MeasureViewProps, 'projectKey' | 'measure' | 'filter'> & { list: ScoredRunList }) {
  const { projectKey, measure, filter, list } = props
  const { runs, total, withoutData } = list
  const pages = Math.max(1, Math.ceil(total / SCORECARD_RUNS_PAGE))
  const page = (to: number) => measureHref(projectKey, measure, { ...filter, page: to })
  return (
    <section aria-label="The runs behind it" className="space-y-3">
      <div>
        <h3 className="text-base font-medium">The runs behind it</h3>
        <p className="text-sm text-muted-foreground">
          {counted(total, 'run')} with data.
          {withoutData > 0 && ` ${counted(withoutData, 'run says', 'runs say')} nothing about it.`}
          {filter.version !== null && ' Only those with the instructions you picked.'}
        </p>
      </div>
      {runs.length > 0 && (
        <RowList>
          {runs.map((run) => (
            <Row
              key={run.id}
              title={`${run.workflowName}, ${day(run.finishedAt)}`}
              href={recordingHref(projectKey, run.id)}
              meta={`Ended ${minute(run.finishedAt)}`}
            >
              <span className="text-sm tabular-nums">
                <span className="text-xs text-muted-foreground">{MEASURES[measure].label}: </span>
                {runValueText(measure, run)}
              </span>
              <RunStatusBadge status={run.status} />
            </Row>
          ))}
        </RowList>
      )}
      {pages > 1 && (
        <nav aria-label="Pages" className="flex justify-between gap-4 text-sm">
          {filter.page > 1 ? (
            <Link href={page(filter.page - 1)} className={LINK}>
              Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground tabular-nums">
            Page {number(filter.page)} of {number(pages)}
          </span>
          {filter.page < pages ? (
            <Link href={page(filter.page + 1)} className={LINK}>
              Older
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </section>
  )
}
