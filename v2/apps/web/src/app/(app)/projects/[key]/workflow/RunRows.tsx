'use client'
import { RunListSchema, type RunList, type RunStatus } from '@adlc/contracts'
import { Play } from 'lucide-react'
import Link from 'next/link.js'
import { useState } from 'react'
import { toast } from 'sonner'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { Row, RowList } from '../../../../../components/RowList.tsx'
import { RunStatusBadge } from '../../../../../components/RunChips.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { callApi } from '../../../../../lib/callApi.ts'
import { minute } from '../../../../../lib/format.ts'
import { cn } from '../../../../../lib/utils.ts'
import { mergeRuns, RUN_FILTERS, runQuery } from './runs.ts'

interface RunRowsProps {
  projectKey: string
  status: RunStatus | null
  /** The newest runs with that status. */
  page: RunList
}

export function RunFilters({ projectKey, status }: Omit<RunRowsProps, 'page'>) {
  return (
    <nav aria-label="Filter runs" className="flex max-w-full overflow-x-auto rounded-full border bg-card/70 p-1">
      {RUN_FILTERS.map((filter) => (
        <Link
          key={filter.label}
          href={`/projects/${projectKey}/workflow${runQuery(filter.status)}`}
          scroll={false}
          aria-current={filter.status === status ? 'true' : undefined}
          className={cn(
            'rounded-full px-3 py-1 text-xs whitespace-nowrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
            filter.status === status
              ? 'bg-indigo-500/15 font-medium text-indigo-700 dark:text-indigo-300'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {filter.label}
        </Link>
      ))}
    </nav>
  )
}

export function RunRows({ projectKey, status, page }: RunRowsProps) {
  /** Everything shown when older runs were last loaded. */
  const [loaded, setLoaded] = useState<RunList | null>(null)
  const [busy, setBusy] = useState(false)
  const { runs, nextCursor } = mergeRuns(page, loaded)

  async function loadMore(before: string) {
    setBusy(true)
    const { data, problem } = await callApi('GET', `/projects/${projectKey}/runs${runQuery(status, before)}`, {
      schema: RunListSchema,
    })
    setBusy(false)
    if (problem !== undefined) toast.error(problem)
    else setLoaded({ runs: [...runs, ...data.runs], nextCursor: data.nextCursor })
  }

  if (runs.length === 0) {
    return status ? (
      <EmptyState icon={Play} title="No such runs">
        No run has this status now.{' '}
        <Link href={`/projects/${projectKey}/workflow`} className="underline underline-offset-4">
          Show all runs
        </Link>
      </EmptyState>
    ) : (
      <EmptyState icon={Play} title="No runs yet">
        Runs of this project&apos;s workflows show up here.
      </EmptyState>
    )
  }
  return (
    <>
      <RowList>
        {runs.map((run) => (
          <Row
            key={run.id}
            title={run.prompt ?? run.workflowName}
            href={`/projects/${projectKey}/workflow/runs/${run.id}`}
            meta={`${run.workflowName}, ${minute(run.createdAt)}`}
          >
            <RunStatusBadge status={run.status} />
          </Row>
        ))}
      </RowList>
      {nextCursor && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => loadMore(nextCursor)}>
            {busy ? 'Loading...' : 'Load more'}
          </Button>
        </div>
      )}
    </>
  )
}
