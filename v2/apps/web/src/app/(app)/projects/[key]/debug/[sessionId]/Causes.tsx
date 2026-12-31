'use client'
// The causes of a diagnosis and its timeline. A citation opens exactly the piece of evidence it names, next to the cause.
import {
  EvidenceDetailSchema,
  type Cause,
  type Diagnosis,
  type EvidenceDetail,
  type EvidenceRef,
  type RateDiagnosisInput,
} from '@adlc/contracts'
import { CircleCheck, CircleX, X } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { Badge } from '../../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../../components/ui/button.tsx'
import { ScrollArea } from '../../../../../../components/ui/scroll-area.tsx'
import { useApiAction } from '../../../../../../hooks/use-api-action.ts'
import { callApi } from '../../../../../../lib/callApi.ts'
import { Part } from '../../stories/[number]/Part.tsx'
import { missingContent, silentSources, sourceOf } from '../debug.ts'
import { ConfidenceBadge } from '../DebugChips.tsx'

/** With the milliseconds, because the order of two events can depend on them. The day stands at the top of the page. */
const clock = (at: string | null) => (at ? `${at.slice(11, 23)} UTC` : 'no time')

interface Opened {
  /** What it was opened from: the number of a cause, or the timeline. */
  from: number | 'timeline'
  number: number
  detail: EvidenceDetail | null
  problem: string | null
}

interface CausesProps {
  /** The address of the session at the API. */
  path: `/${string}`
  diagnosis: Diagnosis
  /** Whether the person may rate it. */
  canRate: boolean
}

export function Causes({ path, diagnosis, canRate }: CausesProps) {
  const id = useId()
  const { causes, timeline, verdict, rightCause } = diagnosis
  const { busy, run } = useApiAction()
  const [opened, setOpened] = useState<Opened | null>(null)
  /** The last one asked for, so that a slow answer never shows under another citation. */
  const wanted = useRef('')

  async function toggle(from: Opened['from'], number: number) {
    if (opened?.from === from && opened.number === number) {
      wanted.current = ''
      return setOpened(null)
    }
    const key = `${from}/${number}`
    wanted.current = key
    setOpened({ from, number, detail: null, problem: null })
    const query = new URLSearchParams({ diagnosisId: diagnosis.id })
    const answer = await callApi('GET', `${path}/evidence/${number}?${query}`, { schema: EvidenceDetailSchema })
    if (wanted.current !== key) return
    setOpened({ from, number, detail: answer.data ?? null, problem: answer.problem ?? null })
  }

  const rate = (input: Omit<RateDiagnosisInput, 'diagnosisId'>, success: string) =>
    run({ method: 'POST', path: `${path}/rating`, body: { diagnosisId: diagnosis.id, ...input }, success })

  const panel = (from: Opened['from']) =>
    opened?.from === from && (
      <Evidence
        id={`${id}-${from}`}
        opened={opened}
        line={timeline.find(({ number }) => number === opened.number)!}
        onClose={() => void toggle(from, opened.number)}
      />
    )
  const opener = (from: Opened['from'], number: number) => {
    const isOpen = opened?.from === from && opened.number === number
    return { 'aria-expanded': isOpen, 'aria-controls': isOpen ? `${id}-${from}` : undefined }
  }
  const silent = silentSources(diagnosis)

  return (
    <>
      <Part title={causes.length > 1 ? 'Likely causes' : 'Likely cause'}>
        {causes.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing in the evidence points to a cause. The timeline shows everything that is known.
          </p>
        ) : (
          <ol className="divide-y divide-border/60">
            {causes.map((cause, index) => (
              <li key={index} className="space-y-3 py-4 first:pt-0 last:pb-0">
                <CauseText cause={cause} index={index} isRight={verdict === 'right' && rightCause === index} />
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">Evidence:</span>
                  {cause.evidence.map((number) => (
                    <Button
                      key={number}
                      variant={opener(index, number)['aria-expanded'] ? 'default' : 'outline'}
                      size="xs"
                      aria-label={`Evidence ${number} for cause ${index + 1}`}
                      {...opener(index, number)}
                      onClick={() => void toggle(index, number)}
                    >
                      {number}
                    </Button>
                  ))}
                </div>
                {panel(index)}
                {canRate && !(verdict === 'right' && rightCause === index) && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    aria-label={`This was the cause: ${cause.title}`}
                    onClick={() => rate({ verdict: 'right', rightCause: index }, 'Saved as the right cause')}
                  >
                    <CircleCheck aria-hidden />
                    This was the cause
                  </Button>
                )}
              </li>
            ))}
          </ol>
        )}
        {verdict === 'wrong' && (
          <p className="flex items-center gap-2 text-sm">
            <CircleX aria-hidden className="size-4 shrink-0" />
            Someone looked at it and said that this was not the cause.
          </p>
        )}
        {canRate && causes.length > 0 && (
          <div className="flex flex-wrap gap-2 border-t pt-3">
            {verdict !== 'wrong' && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => rate({ verdict: 'wrong' }, 'Saved as not the cause')}
              >
                <CircleX aria-hidden />
                {causes.length > 1 ? 'None of these was the cause' : 'Not the cause'}
              </Button>
            )}
            {verdict !== null && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => rate({ verdict: null }, 'Rating taken back')}
              >
                Take the rating back
              </Button>
            )}
          </div>
        )}
      </Part>
      <Part title="Timeline" count={timeline.length === 1 ? '1 event' : `${timeline.length} events`}>
        {timeline.length > 0 && (
          <ol className="divide-y divide-border/60">
            {timeline.map(({ number, at, source, text }) => {
              const from = sourceOf({ source, text })
              return (
                <li key={number} className="space-y-2 py-1 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    {...opener('timeline', number)}
                    onClick={() => void toggle('timeline', number)}
                    className="flex w-full flex-col gap-1 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 sm:flex-row sm:gap-3"
                  >
                    <span className="shrink-0 font-mono text-xs leading-5 text-muted-foreground tabular-nums sm:w-32">
                      {clock(at)}
                    </span>
                    <span className="min-w-0 flex-1 break-words">
                      <span className="text-muted-foreground">
                        [{number}] {from && `${from}: `}
                      </span>
                      {text}
                    </span>
                  </button>
                  {opened?.from === 'timeline' && opened.number === number && panel('timeline')}
                </li>
              )
            })}
          </ol>
        )}
        {silent.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Nothing from: {silent.join(', ')}. Either nothing happened there, or it was not reported by this coding
            agent or is not set up in the project.
          </p>
        )}
      </Part>
    </>
  )
}

function CauseText({ cause, index, isRight }: { cause: Cause; index: number; isRight: boolean }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-semibold break-words">
          {index + 1}. {cause.title}
        </h4>
        <ConfidenceBadge confidence={cause.confidence} />
        {isRight && (
          <Badge variant="secondary">
            <CircleCheck aria-hidden />
            this was the cause
          </Badge>
        )}
      </div>
      <p className="max-w-3xl text-sm break-words whitespace-pre-wrap">{cause.explanation}</p>
      {cause.nextCheck && (
        <p className="max-w-3xl text-sm break-words">
          <span className="font-medium">To be sure: </span>
          {cause.nextCheck}
        </p>
      )}
    </div>
  )
}

function Evidence(props: { id: string; opened: Opened; line: EvidenceRef; onClose: () => void }) {
  const { id, opened, line, onClose } = props
  const { detail, problem } = opened
  const missing = detail && missingContent(detail)
  return (
    <section id={id} aria-label={`Evidence ${line.number}`} className="space-y-2 rounded-lg border bg-muted/40 p-3">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-sm break-words">
          <span className="font-medium">
            [{line.number}] {[sourceOf(line), clock(line.at)].filter(Boolean).join(', ')}:{' '}
          </span>
          {line.text}
        </p>
        <Button variant="ghost" size="icon-xs" aria-label="Close the evidence" onClick={onClose}>
          <X aria-hidden />
        </Button>
      </div>
      <div role="status" className="text-sm text-muted-foreground">
        {problem ?? missing ?? (detail ? null : 'Loading...')}
      </div>
      {detail?.content && (
        <ScrollArea className="rounded-md border bg-background" viewportClassName="max-h-80">
          <pre className="px-3 py-2 font-mono text-xs break-words whitespace-pre-wrap">{detail.content}</pre>
        </ScrollArea>
      )}
      {detail?.truncated && detail.content && (
        <p className="text-xs text-muted-foreground">
          It was too long, so the middle was left out when it was recorded.
        </p>
      )}
    </section>
  )
}
