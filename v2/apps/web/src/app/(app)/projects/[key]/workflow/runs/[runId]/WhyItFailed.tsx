'use client'
// From a failed run to its most likely cause with one click.
import { can, type Actor, type DebugSessionSummary, type Run } from '@adlc/contracts'
import Link from 'next/link.js'
import { Button } from '../../../../../../../components/ui/button.tsx'
import { useApiAction } from '../../../../../../../hooks/use-api-action.ts'
import { minute } from '../../../../../../../lib/format.ts'
import { Part } from '../../../stories/[number]/Part.tsx'
import { isBusy, titleOf } from '../../../debug/debug.ts'
import { DebugStatusBadge } from '../../../debug/DebugChips.tsx'

interface WhyItFailedProps {
  projectKey: string
  actor: Actor
  run: Pick<Run, 'id' | 'status' | 'userId'>
  /** The debug sessions of the run, the newest first. */
  sessions: DebugSessionSummary[]
}

/** Shows nothing for a run in which nothing failed. */
export function WhyItFailed({ projectKey, actor, run, sessions }: WhyItFailedProps) {
  const { busy, run: act } = useApiAction()
  if (sessions.length === 0) {
    if (run.status !== 'failed' || !can(actor, 'debug.run', { ownerId: run.userId })) return null
    return (
      <Button
        variant="outline"
        className="w-fit"
        disabled={busy}
        onClick={() =>
          act({
            method: 'POST',
            path: `/projects/${projectKey}/debug/sessions`,
            body: { runId: run.id },
            success: 'Looking for the cause',
          })
        }
      >
        Find out why it failed
      </Button>
    )
  }
  return (
    <Part title="Why something failed">
      <ul className="divide-y divide-border/60">
        {sessions.map((summary) => {
          const { session, cause } = summary
          return (
            <li key={session.id} className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0">
              <div className="min-w-0 text-sm">
                <Link
                  href={`/projects/${projectKey}/debug/${session.id}`}
                  className="font-medium break-words underline underline-offset-4 hover:no-underline"
                >
                  {cause?.title ?? (isBusy(session.status) ? 'Looking for the cause' : 'Open the failure')}
                </Link>
                <p className="text-xs break-words text-muted-foreground tabular-nums">
                  {titleOf(summary)}, {minute(session.createdAt)}
                </p>
              </div>
              <DebugStatusBadge status={session.status} />
            </li>
          )
        })}
      </ul>
    </Part>
  )
}
