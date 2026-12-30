// A number of the scorecards. Too few runs and missing data look like what they are, and not like a bad result.
import { SCORECARD_RUNS_MIN, type Measured, type QualityMeasure } from '@adlc/contracts'
import { CircleDashed, Hourglass } from 'lucide-react'
import { counted, NOT_REPORTED, tooFewText, valueText } from './quality.ts'

export function MeasuredValue({ measure, measured }: { measure: QualityMeasure; measured: Measured }) {
  if (measured.kind === 'value') {
    return (
      <>
        <span className="block text-base font-semibold tabular-nums">{valueText(measure, measured.value)}</span>
        <span className="block text-xs text-muted-foreground tabular-nums">{counted(measured.runs, 'run')}</span>
      </>
    )
  }
  const isFew = measured.kind === 'too_few'
  const Icon = isFew ? Hourglass : CircleDashed
  return (
    <span
      title={isFew ? tooFewText(measured.runs) : NOT_REPORTED}
      className="block text-xs text-muted-foreground italic tabular-nums"
    >
      <Icon aria-hidden className="mr-1 inline size-3 align-[-2px]" />
      {isFew ? `Too few runs (${measured.runs} of ${SCORECARD_RUNS_MIN})` : 'Not reported'}
    </span>
  )
}
