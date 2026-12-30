// The scorecard: a row for each measure, and a column for each coding agent, agent, workflow or model.
import {
  QUALITY_MEASURES,
  SCORECARD_RUNS_MIN,
  type QualityMeasure,
  type Score,
  type Scorecard,
  type ScorecardQuery,
  type ScorecardRow,
} from '@adlc/contracts'
import Link from 'next/link.js'
import { Card } from '../../../../../../components/ui/card.tsx'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../../../../../components/ui/table.tsx'
import { MeasuredValue } from '../MeasuredValue.tsx'
import { MeasureHelp } from '../MeasureHelp.tsx'
import { aboutOf, besideMeasure, endedText, measureHref, MEASURES, pointText } from '../quality.ts'

/** The first column stays while the others move under it. */
const NAMES = 'sticky left-0 z-10 bg-card'
const COLUMN = 'min-w-36 align-top'

interface ScorecardTableProps {
  projectKey: string
  query: ScorecardQuery
  scorecard: Scorecard
}

export function ScorecardTable({ projectKey, query, scorecard: { by, all, rows } }: ScorecardTableProps) {
  // Null is all runs, and an empty text is the row whose name is not known.
  const columns: { of: string | null; score: Score }[] = [
    { of: null, score: all },
    ...rows.map((row: ScorecardRow) => ({ of: row.name ?? '', score: row })),
  ]
  const href = (measure: QualityMeasure, of: string | null) => measureHref(projectKey, measure, { ...query, of })
  return (
    <Card className="py-0">
      <div
        role="region"
        aria-label="Scorecard"
        tabIndex={0}
        className="overflow-x-auto outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Table>
          <caption className="sr-only">
            How the runs of this project went. A number needs {SCORECARD_RUNS_MIN} runs, and opens the runs behind it.
          </caption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className={NAMES}>Measure</TableHead>
              {columns.map(({ of }) => (
                <TableHead key={of} className="min-w-36 py-2 text-sm font-semibold break-words text-foreground">
                  {aboutOf(by, of)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow className="hover:bg-transparent">
              <th scope="row" className={`${NAMES} px-3 py-2 text-left align-top font-medium`}>
                Runs
              </th>
              {columns.map(({ of, score }) => {
                const { counted, apart } = endedText(score.ended)
                return (
                  <TableCell key={of} className={`${COLUMN} text-xs tabular-nums`}>
                    {counted}
                    {apart && <span className="block text-muted-foreground">{apart}</span>}
                  </TableCell>
                )
              })}
            </TableRow>
            {QUALITY_MEASURES.map((measure) => (
              <TableRow key={measure} className="hover:bg-transparent">
                <th scope="row" className={`${NAMES} px-3 py-2 text-left align-top font-medium`}>
                  <span className="flex w-28 items-start gap-1 sm:w-48">
                    <span className="min-w-0 pt-0.5">{MEASURES[measure].label}</span>
                    <MeasureHelp measure={measure} />
                  </span>
                </th>
                {columns.map(({ of, score }) => {
                  const beside = besideMeasure(measure, score)
                  const measured = score.measures[measure]
                  return (
                    <TableCell key={of} className={`${COLUMN} p-1`}>
                      <Link
                        href={href(measure, of)}
                        aria-label={`${MEASURES[measure].label}, ${aboutOf(by, of)}: ${pointText(measure, measured)}. See the runs`}
                        className="block rounded-md px-2 py-1 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <MeasuredValue measure={measure} measured={measured} />
                      </Link>
                      {beside && <p className="px-2 pb-1 text-xs text-amber-700 dark:text-amber-300">{beside}</p>}
                    </TableCell>
                  )
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Card>
  )
}
