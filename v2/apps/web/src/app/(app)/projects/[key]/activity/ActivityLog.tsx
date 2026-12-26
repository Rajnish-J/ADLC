'use client'
// The activity of a project as a feed of sentences or as the audit table, with older entries on demand.
import { AuditPageSchema, type AuditPage } from '@adlc/contracts'
import { Activity } from 'lucide-react'
import Link from 'next/link.js'
import { useState } from 'react'
import { toast } from 'sonner'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { callApi } from '../../../../../lib/callApi.ts'
import {
  auditQuery,
  isFiltered,
  mergePages,
  pageQuery,
  type ActivityFilter,
  type ActivityView,
  type Names,
} from './activity.ts'
import { ActivityFeed } from './ActivityFeed.tsx'
import { AuditTable } from './AuditTable.tsx'

interface ActivityLogProps {
  projectKey: string
  view: ActivityView
  filter: ActivityFilter
  /** The newest entries that match. */
  page: AuditPage
  names: Names
}

export function ActivityLog({ projectKey, view, filter, page, names }: ActivityLogProps) {
  /** Everything shown when older entries were last loaded. */
  const [loaded, setLoaded] = useState<AuditPage | null>(null)
  const [busy, setBusy] = useState(false)
  const shown = mergePages(page, loaded)

  async function loadMore(before: number) {
    setBusy(true)
    const { data, problem } = await callApi('GET', `/projects/${projectKey}/audit${auditQuery(filter, before)}`, {
      schema: AuditPageSchema,
    })
    setBusy(false)
    if (problem !== undefined) toast.error(problem)
    else setLoaded(mergePages(shown, data))
  }

  if (shown.entries.length === 0) {
    return isFiltered(filter) ? (
      <EmptyState icon={Activity} title="No such activity">
        Nothing matches these filters.{' '}
        <Link
          href={`/projects/${projectKey}/activity${pageQuery(view, { actorId: null, targetType: null, action: null })}`}
          className="underline underline-offset-4"
        >
          Show all activity
        </Link>
      </EmptyState>
    ) : (
      <EmptyState icon={Activity} title="No activity yet">
        Changes in this project show up here.
      </EmptyState>
    )
  }
  // Someone who left the organization may still be named by the entries.
  const actors = Object.fromEntries(shown.actors.map(({ id, displayName }) => [id, displayName]))
  const props = { entries: shown.entries, names: { ...names, people: { ...names.people, ...actors } } }
  const { nextCursor } = shown
  return (
    <>
      {view === 'audit' ? <AuditTable {...props} /> : <ActivityFeed {...props} />}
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
