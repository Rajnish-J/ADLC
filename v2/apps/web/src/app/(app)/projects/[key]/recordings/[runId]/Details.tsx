'use client'
// Everything about one row of the timeline. What agents wrote is shown as text and never as Markdown or HTML.
import {
  EventContentSchema,
  EvidenceContentSchema,
  type Project,
  type RecordingAbout,
  type RunEvent,
} from '@adlc/contracts'
import Link from 'next/link.js'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { StepStatusBadge } from '../../../../../../components/RunChips.tsx'
import { Button } from '../../../../../../components/ui/button.tsx'
import { ScrollArea } from '../../../../../../components/ui/scroll-area.tsx'
import { KINDS } from '../../../../../../components/workflow/kinds.ts'
import { useApiData } from '../../../../../../hooks/use-api-data.ts'
import { duration } from '../../../../../../lib/format.ts'
import { harnessName } from '../../../../../../lib/harnesses.ts'
import { contextHref } from '../../context/context.ts'
import { Problem } from '../../context/SearchView.tsx'
import { LongText } from '../../workflow/runs/[runId]/LongText.tsx'
import { describePatch } from '../../workflow/runs/[runId]/run.ts'
import { counted } from '../recordings.ts'
import { foldText, patchOf, textOf, type Row, type Section } from '../timeline.ts'
import { TryAgain } from './TryAgain.tsx'

interface DetailsProps {
  project: Pick<Project, 'key' | 'settings'>
  about: RecordingAbout
  row: Row
  /** Shows another event, by its number. */
  onPick: (seq: number) => void
}

const LINK = 'underline underline-offset-4 hover:no-underline'
const LISTED = 100

export function Details({ project, about, row, onPick }: DetailsProps) {
  if (row.kind === 'event') return <EventDetails project={project} about={about} event={row.event} />
  if (row.kind === 'step') return <StepDetails project={project} about={about} section={row.section} />
  if (row.kind === 'round') {
    return (
      <Frame title={`Round ${row.round.number}`}>
        <p className="text-sm">{row.round.text}</p>
        <Said>A round goes from what led to a change until something was tried. The arrow keys go into it.</Said>
      </Frame>
    )
  }
  const { events } = row.fold
  return (
    <Frame title={foldText(row.fold)}>
      <ul className="space-y-1 text-sm">
        {events.slice(0, LISTED).map((event) => (
          <li key={event.seq}>
            <button type="button" className={`text-left break-all ${LINK}`} onClick={() => onPick(event.seq)}>
              {textOf(event)}
            </button>
          </li>
        ))}
      </ul>
      {events.length > LISTED && <Said>And {events.length - LISTED} more. Open the line to see all of them.</Said>}
    </Frame>
  )
}

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-3">
      <h4 className="text-base font-medium break-words">{title}</h4>
      {children}
    </div>
  )
}
const Said = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>

function Facts({ facts }: { facts: [name: string, value: ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      {facts.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="break-words tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Such as 850 ms, 12 s or 3 min 5 s. */
const length = (ms: number) =>
  ms < 1_000 ? `${ms} ms` : duration('1970-01-01T00:00:00.000Z', new Date(ms).toISOString())

function EventDetails({
  project,
  about,
  event,
}: {
  project: DetailsProps['project']
  about: RecordingAbout
  event: RunEvent
}) {
  const { type, at, tool, path, agentName, data } = event
  const facts: [string, ReactNode][] = [['When', `${at.slice(0, 19).replace('T', ' ')} UTC`]]
  if (tool) facts.push(['Tool', tool])
  if (path) facts.push(['File', path])
  if (agentName) facts.push(['Agent', agentName])
  if (typeof data.durationMs === 'number') facts.push(['Took', length(data.durationMs)])
  return (
    <Frame title={textOf(event)}>
      <Facts facts={facts} />
      {type === 'approval.decided' && typeof data.comment === 'string' && data.comment && (
        <p className="text-sm break-words whitespace-pre-wrap">{data.comment}</p>
      )}
      {type === 'capture.paused' && <Said>What happened until it went on was not recorded.</Said>}
      {type === 'evidence.deleted' && <Said>What the platform itself noted is still in this recording.</Said>}
      {type === 'context.given' && typeof data.packageId === 'string' && (
        <p className="text-sm">
          <Link href={contextHref(project.key, { package: data.packageId, run: about.run.id })} className={LINK}>
            See what the agent got
          </Link>
        </p>
      )}
      {type === 'test.finished' && data.result === 'failed' && (
        <p className="text-sm">
          <Link href={`/projects/${project.key}/debug?run=${about.run.id}`} className={LINK}>
            Why did it fail?
          </Link>
        </p>
      )}
      <Output project={project} about={about} event={event} />
      {path && ['tool.called', 'file.changed'].includes(type) && <FileChange about={about} path={path} />}
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          void navigator.clipboard.writeText(window.location.href).then(
            () => toast.success('Link copied'),
            () => toast.error('The link could not be copied. It is the address of this page.'),
          )
        }
      >
        Copy a link to this moment
      </Button>
    </Frame>
  )
}

function Output({
  project,
  about,
  event,
}: {
  project: DetailsProps['project']
  about: RecordingAbout
  event: RunEvent
}) {
  const content = EvidenceContentSchema.safeParse(event.data.content).data
  const isHere = content?.status === 'kept' && about.canReadOutput
  const path = `/projects/${project.key}/runs/${about.run.id}/recording/events/${event.seq}/content` as const
  const { data, problem, retry } = useApiData(isHere ? path : null, EventContentSchema)
  if (!content) return null
  if (content.status === 'withheld') return <Said>The output could hold secrets, so it was never stored.</Said>
  if (content.status === 'expired') return <Said>The output was deleted at its end date.</Said>
  if (!about.canReadOutput) return <Said>There is output. Developers, leads and owners can read it.</Said>
  if (problem) return <Problem problem={problem} retry={retry} />
  if (!data) return <Said>Loading the output...</Said>
  if (data.content === null) return <Said>The output is not here any more.</Said>
  return <LongText label={data.truncated ? 'Output, cut in the middle' : 'Output'} text={data.content} open />
}

function FileChange({ about: { changes }, path }: { about: RecordingAbout; path: string }) {
  if (!changes) return null
  const about = describePatch(changes)
  if (changes.patch === null) return about && <Said>{about}</Said>
  const patch = patchOf(changes.patch, path)
  // A file that was only read is not in there.
  if (patch === null) return null
  return (
    <div className="space-y-2">
      <Said>What the whole run changed in this file. The recording does not have each edit alone.</Said>
      <Diff patch={patch} />
    </div>
  )
}

/** Added and removed lines begin with + and −, so color is not the only sign. */
export function Diff({ patch }: { patch: string }) {
  return (
    <ScrollArea horizontal className="rounded-lg border" viewportClassName="max-h-96">
      <pre className="w-max min-w-full py-2 font-mono text-xs">
        {patch
          .replace(/\n$/, '')
          .split('\n')
          .map((line, at) => (
            <span
              key={at}
              className={`block px-3 ${
                line.startsWith('+')
                  ? 'bg-emerald-500/15'
                  : line.startsWith('-')
                    ? 'bg-rose-500/15'
                    : line.startsWith('@@')
                      ? 'text-muted-foreground'
                      : ''
              }`}
            >
              {line || ' '}
            </span>
          ))}
      </pre>
    </ScrollArea>
  )
}

function StepDetails({
  project,
  about,
  section,
}: {
  project: DetailsProps['project']
  about: RecordingAbout
  section: Section
}) {
  const { step, title, events, failures } = section
  if (!step) {
    return (
      <Frame title={title}>
        <p className="text-sm">{counted(events.length, 'event')}</p>
      </Frame>
    )
  }
  const { approval, gateReason, plan, output, error, changedFiles } = step
  const facts: [string, ReactNode][] = [['Kind', KINDS[step.kind].name]]
  if (step.agentSlug) facts.push(['Agent', step.agentSlug])
  if (step.harness) facts.push(['Works in', harnessName(step.harness)])
  if (step.model) facts.push(['Model', step.model])
  if (step.startedAt && step.finishedAt) facts.push(['Took', duration(step.startedAt, step.finishedAt)])
  facts.push(['Events', `${events.length}${failures > 0 ? `, ${counted(failures, 'failure')}` : ''}`])
  return (
    <Frame title={title}>
      <StepStatusBadge status={step.status} />
      <Facts facts={facts} />
      {step.takenFromRunId && <Said>This run did not do the step itself. It took it over from an earlier run.</Said>}
      {error && <p className="text-sm break-words text-destructive">{error}</p>}
      {gateReason && <p className="text-sm break-words">{gateReason}</p>}
      {approval && (
        <p className="text-sm break-words whitespace-pre-wrap">
          {approval.approved ? 'Approved' : 'Rejected'}
          {approval.comment && `: ${approval.comment}`}
        </p>
      )}
      {plan && <LongText label="Plan" text={plan} />}
      {output && <LongText label="What the agent said" text={output} />}
      {changedFiles.length > 0 && (
        <LongText label={`Changed files (${changedFiles.length})`} text={changedFiles.join('\n')} />
      )}
      <TryAgain project={project} about={about} step={step} title={title} />
    </Frame>
  )
}
