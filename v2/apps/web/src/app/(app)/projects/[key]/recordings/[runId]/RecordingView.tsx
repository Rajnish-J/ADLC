// One recording: what the run was, how complete the recording is, and the timeline to play it back.
import { API_BASE_PATH, type Project, type RecordingAbout, type RecordingInsights } from '@adlc/contracts'
import Link from 'next/link.js'
import { RunStatusBadge } from '../../../../../../components/RunChips.tsx'
import { Button } from '../../../../../../components/ui/button.tsx'
import { minute, words } from '../../../../../../lib/format.ts'
import type { PatternHelp } from '../PatternActions.tsx'
import { compareHref, factsOf, gapsOf, recordingHref, titleOf } from '../recordings.ts'
import type { Place } from '../timeline.ts'
import { Player } from './Player.tsx'

interface RecordingViewProps {
  project: Pick<Project, 'key' | 'settings'>
  about: RecordingAbout
  /** Where to open it. Null for the beginning, or for a failed run, the failure. */
  place: Place | null
  /** Null while the run goes on. */
  insights: RecordingInsights | null
  help: PatternHelp
}

const LINK = 'underline underline-offset-4 hover:no-underline'

export function RecordingView({ project, about, place, insights, help }: RecordingViewProps) {
  const { key } = project
  const { run, story, steps, retries, completeness } = about
  const gaps = gapsOf(completeness)
  const labelOf = (stepId: string | null) => steps.find((step) => step.stepId === stepId)?.label ?? 'a step'
  return (
    <>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-semibold tracking-tight break-words">{titleOf(about)}</h3>
          <RunStatusBadge status={run.status} />
        </div>
        <p className="text-sm break-words text-muted-foreground tabular-nums">
          {factsOf(about).join(', ')}, {minute(run.createdAt)}
        </p>
        {run.error && <p className="text-sm break-words text-destructive">{run.error}</p>}
        {run.fromStepId && (
          <p className="text-sm break-words">
            Tried again from {labelOf(run.fromStepId)}
            {run.parentRunId ? (
              <>
                {' of '}
                <Link href={recordingHref(key, run.parentRunId, { step: run.fromStepId })} className={LINK}>
                  an earlier run
                </Link>
                .{' '}
                <Link href={compareHref(key, run.parentRunId, run.id)} className={LINK}>
                  Compare the two
                </Link>
              </>
            ) : (
              ' of an earlier run, which is deleted.'
            )}
          </p>
        )}
        {run.retryInstruction && (
          <p className="max-w-3xl text-sm break-words whitespace-pre-wrap">
            <span className="text-muted-foreground">To do differently: </span>
            {run.retryInstruction}
          </p>
        )}
        {retries.length > 0 && (
          <ul className="space-y-1 text-sm">
            {retries.map(({ id, fromStepId, status }) => (
              <li key={id} className="break-words">
                Tried again later from {labelOf(fromStepId)}: {words(status)}.{' '}
                <Link href={recordingHref(key, id)} className={LINK}>
                  Open
                </Link>{' '}
                <Link href={compareHref(key, run.id, id)} className={LINK}>
                  Compare
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href={`/projects/${key}/workflow/runs/${run.id}`} />}
          >
            Open the run
          </Button>
          {story && (
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link href={`/projects/${key}/stories/${story.number}`} />}
            >
              Open the story
            </Button>
          )}
          <Button variant="outline" nativeButton={false} render={<Link href={compareHref(key, run.id)} />}>
            Compare with another run
          </Button>
          <Button
            variant="outline"
            nativeButton={false}
            render={<a href={`${API_BASE_PATH}/projects/${key}/runs/${run.id}/recording/export`} download />}
          >
            Export
          </Button>
        </div>
        {gaps.length > 0 && (
          <ul aria-label="What is not in this recording" className="max-w-3xl space-y-1 text-xs text-muted-foreground">
            {gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        )}
      </div>
      {/* Once evidence is deleted, nothing that was loaded before may stay. */}
      <Player
        key={`${run.id} ${completeness.isDeleted}`}
        project={project}
        about={about}
        place={place}
        insights={insights}
        help={help}
      />
    </>
  )
}
