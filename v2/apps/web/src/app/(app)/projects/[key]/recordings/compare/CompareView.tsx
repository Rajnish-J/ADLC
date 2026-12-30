// Two runs next to each other, and where they went apart. On a phone the two are below each other.
import type { RunComparison, RunEvent } from '@adlc/contracts'
import Link from 'next/link.js'
import type { ReactNode } from 'react'
import { RunStatusBadge } from '../../../../../../components/RunChips.tsx'
import { Badge } from '../../../../../../components/ui/badge.tsx'
import { minute } from '../../../../../../lib/format.ts'
import { Part } from '../../stories/[number]/Part.tsx'
import { agentsOf, counted, gapsOf, recordingHref, titleOf } from '../recordings.ts'
import { textOf } from '../timeline.ts'
import { fileText, isOtherFile, isOtherStep, namesOf, stepText, testsText, timeText } from './compare.ts'

const LINK = 'underline underline-offset-4 hover:no-underline'

export function CompareView({ projectKey, comparison }: { projectKey: string; comparison: RunComparison }) {
  const { a, b, isSameStory, stepsMatch, steps, firstDifference, files } = comparison
  const names = namesOf(comparison)
  const titles = [titleOf(a), titleOf(b)]
  const apart = steps.find(({ stepId }) => stepId === firstDifference?.stepId)
  const eventOf = (side: 'a' | 'b') => (
    <Moment projectKey={projectKey} runId={comparison[side].run.id} event={firstDifference?.[side] ?? null} />
  )
  return (
    <div className="space-y-4">
      <h3 className="text-lg font-semibold tracking-tight break-words">
        {titles[0] === titles[1] ? titles[0] : 'Two runs compared'}
      </h3>
      {!isSameStory && (
        <p className="text-sm text-muted-foreground">
          The two did not work on the same story, so many differences say nothing.
        </p>
      )}
      <Two
        names={names}
        a={<Head projectKey={projectKey} side={a} title={titles[0]!} />}
        b={<Head projectKey={projectKey} side={b} title={titles[1]!} />}
      />
      <Part title={apart ? `They went apart in ${apart.label}` : 'Where they went apart'}>
        {!stepsMatch ? (
          <p className="text-sm">
            They followed different workflows, so there is no step at which they can be compared. Their files and tests
            are below.
          </p>
        ) : firstDifference ? (
          <>
            <p className="text-sm text-muted-foreground">
              The first change, command, test or decision that was not the same. What was only read does not count.
            </p>
            <Two names={names} a={eventOf('a')} b={eventOf('b')} />
          </>
        ) : (
          <p className="text-sm">
            They did not. Both made the same changes, and had the same results of commands, tests and decisions.
          </p>
        )}
      </Part>
      <Part title="Results">
        <Rows>
          <Pair name="Tests" names={names} a={testsText(a.tests)} b={testsText(b.tests)} />
          <Pair name="Time" names={names} a={timeText(a)} b={timeText(b)} />
          <Pair name="Tries of one step" names={names} a={a.attempts} b={b.attempts} />
        </Rows>
      </Part>
      {steps.length > 0 && (
        <Part title="Steps">
          <Rows>
            {steps.map((step) => (
              <Pair
                key={step.stepId}
                name={step.label}
                names={names}
                a={stepText(step.a)}
                b={stepText(step.b)}
                isOther={isOtherStep(step)}
              />
            ))}
          </Rows>
        </Part>
      )}
      <Part title="Changed files" count={files.length > 0 ? counted(files.length, 'file') : ''}>
        {files.length === 0 ? (
          <p className="text-sm text-muted-foreground">Neither of the two changed a file.</p>
        ) : (
          <Rows>
            {files.map((file) => (
              <Pair
                key={file.path}
                name={file.path}
                names={names}
                a={fileText(file.a)}
                b={fileText(file.b)}
                isOther={isOtherFile(file)}
              />
            ))}
          </Rows>
        )}
      </Part>
    </div>
  )
}

const Rows = ({ children }: { children: ReactNode }) => <ul className="divide-y divide-border/60">{children}</ul>

function Two({ names, a, b }: { names: [string, string]; a: ReactNode; b: ReactNode }) {
  return (
    <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {[a, b].map((side, at) => (
        <div key={names[at]} className="min-w-0 space-y-1 text-sm">
          <p className="text-xs text-muted-foreground">{names[at]}</p>
          {side}
        </div>
      ))}
    </div>
  )
}

interface PairProps {
  name: string
  names: [string, string]
  a: ReactNode
  b: ReactNode
  /** Whether to say that the two are not the same. */
  isOther?: boolean
}

function Pair({ name, names, a, b, isOther = false }: PairProps) {
  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0">
      <p className="flex flex-wrap items-center gap-2 text-sm font-medium break-all">
        {name}
        {isOther && <Badge variant="outline">not the same</Badge>}
      </p>
      <Two
        names={names}
        a={<p className="break-words tabular-nums">{a}</p>}
        b={<p className="break-words tabular-nums">{b}</p>}
      />
    </li>
  )
}

function Head({ projectKey, side, title }: { projectKey: string; side: RunComparison['a']; title: string }) {
  const { run, completeness } = side
  return (
    <>
      <p className="flex flex-wrap items-center gap-2 font-medium break-words">
        <Link href={recordingHref(projectKey, run.id)} className={LINK} aria-label={`Open the recording of ${title}`}>
          {minute(run.createdAt)}
        </Link>
        <RunStatusBadge status={run.status} />
      </p>
      <p className="text-xs break-words text-muted-foreground tabular-nums">
        {run.workflowName}, {agentsOf(completeness)}, {counted(side.events, 'event')}
      </p>
      {gapsOf(completeness).map((gap) => (
        <p key={gap} className="text-xs text-muted-foreground">
          {gap}
        </p>
      ))}
    </>
  )
}

function Moment({ projectKey, runId, event }: { projectKey: string; runId: string; event: RunEvent | null }) {
  if (!event) return <p>Did nothing more in this step</p>
  return (
    <p className="break-words">
      {textOf(event)}{' '}
      <Link href={recordingHref(projectKey, runId, { seq: event.seq })} className={`text-muted-foreground ${LINK}`}>
        Open this moment
      </Link>
    </p>
  )
}
