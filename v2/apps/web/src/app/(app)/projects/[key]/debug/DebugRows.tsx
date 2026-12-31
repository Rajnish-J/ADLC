// The debug sessions of a project, and its flaky tests.
import { FLAKY_DAYS, type DebugSessionList, type DebugSessionSummary, type FlakyTest } from '@adlc/contracts'
import { Bug, SearchX, Shuffle } from 'lucide-react'
import Link from 'next/link.js'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { Row, RowList } from '../../../../../components/RowList.tsx'
import { day, minute } from '../../../../../lib/format.ts'
import { insightOf } from '../insights.ts'
import { flakyText, isBusy, pagePath, resultOf, titleOf, type DebugFilter } from './debug.ts'
import { ConfidenceBadge, DebugStatusBadge } from './DebugChips.tsx'

function SessionRow({ projectKey, summary }: { projectKey: string; summary: DebugSessionSummary }) {
  const { session, run, story, testRun, cause } = summary
  return (
    <li className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-medium break-words">
          <Link href={`/projects/${projectKey}/debug/${session.id}`} className="hover:underline">
            {titleOf(summary)}
          </Link>
        </p>
        <p className="text-sm break-words">
          {cause ? (
            <>
              <span className="text-muted-foreground">Most likely: </span>
              {cause.title}
            </>
          ) : (
            <span className="text-muted-foreground">
              {isBusy(session.status) ? 'The cause is not known yet.' : 'No cause to show.'}
            </span>
          )}
        </p>
        <p className="text-xs break-words text-muted-foreground tabular-nums">
          {[testRun && resultOf(testRun), story && `${story.key} ${story.title}`, run.workflowName]
            .filter(Boolean)
            .join(', ')}
          , {minute(session.createdAt)}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {cause && <ConfidenceBadge confidence={cause.confidence} />}
        <DebugStatusBadge status={session.status} />
      </div>
    </li>
  )
}

interface DebugRowsProps extends DebugSessionList {
  projectKey: string
  filter: DebugFilter
  filtered: boolean
  /** Whether newer ones were left out. */
  isOlder: boolean
}

export function DebugRows({ projectKey, sessions, nextCursor, filter, filtered, isOlder }: DebugRowsProps) {
  if (sessions.length === 0) {
    return filtered || isOlder ? (
      <EmptyState icon={SearchX} title="No failure matches">
        Change or clear the filters to see more.
      </EmptyState>
    ) : (
      <EmptyState icon={Bug} title="Nothing has failed yet">
        {insightOf('Debug').about}
      </EmptyState>
    )
  }
  const here = pagePath(projectKey, filter)
  const link = 'text-sm underline underline-offset-4 hover:no-underline'
  return (
    <div className="space-y-3">
      <RowList>
        {sessions.map((summary) => (
          <SessionRow key={summary.session.id} projectKey={projectKey} summary={summary} />
        ))}
      </RowList>
      {(isOlder || nextCursor) && (
        <nav aria-label="Pages" className="flex justify-between gap-4">
          {isOlder ? (
            <Link href={here} className={link}>
              Newest
            </Link>
          ) : (
            <span />
          )}
          {nextCursor && (
            <Link href={`${here}${here.includes('?') ? '&' : '?'}before=${nextCursor}`} className={link}>
              Older
            </Link>
          )}
        </nav>
      )}
    </div>
  )
}

export function FlakyRows({ tests }: { tests: FlakyTest[] }) {
  return (
    <div className="space-y-3">
      <p className="max-w-3xl text-sm text-muted-foreground">
        These tests both passed and failed on the same code in the last {FLAKY_DAYS} days. The computer, the network or
        a database can be the reason too.
      </p>
      {tests.length === 0 ? (
        <EmptyState icon={Shuffle} title="No flaky tests">
          A test shows up here once it passed and failed without a change of the code in between.
        </EmptyState>
      ) : (
        <RowList>
          {tests.map((test) => (
            <Row
              key={JSON.stringify([test.runner, test.file, test.name])}
              title={test.name}
              meta={[test.file, flakyText(test)].filter(Boolean).join(', ')}
            >
              <span className="text-xs text-muted-foreground tabular-nums">last {day(test.lastSeen)}</span>
            </Row>
          ))}
        </RowList>
      )}
    </div>
  )
}
