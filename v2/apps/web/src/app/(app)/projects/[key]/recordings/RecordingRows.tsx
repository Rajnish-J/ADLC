// The recordings of a project, and the same rows to pick a second one from.
import type { RecordingSummary } from '@adlc/contracts'
import { History, SearchX } from 'lucide-react'
import Link from 'next/link.js'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { RowList } from '../../../../../components/RowList.tsx'
import { RunStatusBadge } from '../../../../../components/RunChips.tsx'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { minute } from '../../../../../lib/format.ts'
import { insightOf } from '../insights.ts'
import { compareHref, factsOf, gapWords, listHref, recordingHref, titleOf, type RecordingFilter } from './recordings.ts'

const LINK = 'underline underline-offset-4 hover:no-underline'

interface RecordingRowProps {
  recording: RecordingSummary
  /** Where its title leads. */
  href: string
  /** Where it can be compared. Left out in the list that picks for a comparison. */
  compare?: string
}

export function RecordingRow({ recording, href, compare }: RecordingRowProps) {
  const { run, completeness } = recording
  const title = titleOf(recording)
  return (
    <li className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-medium break-words">
          <Link href={href} className="hover:underline">
            {title}
          </Link>
        </p>
        <p className="text-xs break-words text-muted-foreground tabular-nums">
          {factsOf(recording).join(', ')}, {minute(run.createdAt)}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {gapWords(completeness).map((gap) => (
          <Badge key={gap} variant="outline">
            {gap}
          </Badge>
        ))}
        {run.parentRunId && <Badge variant="outline">tried again</Badge>}
        <RunStatusBadge status={run.status} />
        {compare && (
          <Link href={compare} aria-label={`Compare ${title}`} className={`text-xs text-muted-foreground ${LINK}`}>
            Compare
          </Link>
        )}
      </div>
    </li>
  )
}

interface RecordingRowsProps {
  projectKey: string
  recordings: RecordingSummary[]
  nextCursor: string | null
  filter: RecordingFilter
  filtered: boolean
  /** Whether newer ones were left out. */
  isOlder: boolean
}

export function RecordingRows({ projectKey, recordings, nextCursor, filter, filtered, isOlder }: RecordingRowsProps) {
  if (recordings.length === 0) {
    return filtered || isOlder ? (
      <EmptyState icon={SearchX} title="No recording matches">
        Change or clear the filters to see more.
      </EmptyState>
    ) : (
      <EmptyState icon={History} title="Nothing is recorded yet">
        {insightOf('Recordings').about}
      </EmptyState>
    )
  }
  const here = listHref(projectKey, filter)
  return (
    <div className="space-y-3">
      <RowList>
        {recordings.map((recording) => (
          <RecordingRow
            key={recording.run.id}
            recording={recording}
            href={recordingHref(projectKey, recording.run.id)}
            compare={compareHref(projectKey, recording.run.id)}
          />
        ))}
      </RowList>
      {(isOlder || nextCursor) && (
        <nav aria-label="Pages" className="flex justify-between gap-4 text-sm">
          {isOlder ? (
            <Link href={here} className={LINK}>
              Newest
            </Link>
          ) : (
            <span />
          )}
          {nextCursor && (
            <Link href={`${here}${here.includes('?') ? '&' : '?'}before=${nextCursor}`} className={LINK}>
              Older
            </Link>
          )}
        </nav>
      )}
    </div>
  )
}
