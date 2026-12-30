'use client'
// The rows of a recording. Only those in sight are in the page, so that 10,000 of them scroll like ten. For that, each
// has the same height, and the details have the whole text.
import { isFailure, type RunEvent } from '@adlc/contracts'
import {
  ChevronDown,
  ChevronRight,
  CircleDot,
  Eye,
  FilePen,
  FlaskConical,
  Pause,
  ShieldCheck,
  SquareTerminal,
  UserCheck,
  type LucideIcon,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from 'react'
import { StepStatusBadge } from '../../../../../../components/RunChips.tsx'
import { Badge } from '../../../../../../components/ui/badge.tsx'
import { cn } from '../../../../../../lib/utils.ts'
import { counted } from '../recordings.ts'
import { clock, foldText, textOf, type Row } from '../timeline.ts'

const ROW_PX = 40
/** Rows above and below what is in sight, so that fast scrolling shows no gaps. */
const EXTRA = 12
const STEP_PX = (EXTRA / 2) * ROW_PX

const idOf = (row: Row) => `row-${row.key.replaceAll(/\s/g, '-')}`

function iconOf({ type }: RunEvent): LucideIcon {
  if (type === 'command.finished') return SquareTerminal
  if (type === 'test.finished') return FlaskConical
  if (type === 'gate.evaluated') return ShieldCheck
  if (type.startsWith('approval.') || type === 'plan.submitted') return UserCheck
  if (type === 'file.changed' || type === 'tool.called' || type === 'tool.failed') return FilePen
  return type.startsWith('capture.') ? Pause : CircleDot
}

interface TimelineProps {
  ref: Ref<HTMLDivElement>
  rows: Row[]
  /** The place of the picked row. Less than 0 for none. */
  at: number
  /** Whether a person or the address picked it, and not the page. */
  isPicked: boolean
  /** When the run began. */
  start: string
  onPick: (row: Row) => void
  onToggle: (row: Row) => void
  onKeyDown: (event: KeyboardEvent) => void
}

export function Timeline({ ref, rows, at, isPicked, start, onPick, onToggle, onKeyDown }: TimelineProps) {
  const box = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ top: 0, height: 640 })
  const measure = useCallback(() => {
    if (!box.current) return
    const { scrollTop, clientHeight: height } = box.current
    // In steps, so that the rows are only drawn again when others are needed.
    const top = scrollTop - (scrollTop % STEP_PX)
    setView((now) => (now.top === top && now.height === height ? now : { top, height }))
  }, [])

  useEffect(() => {
    const seen = new ResizeObserver(measure)
    seen.observe(box.current!)
    return () => seen.disconnect()
  }, [measure])

  // A picked row comes into sight once. After that the person can scroll away from it.
  const picked = rows[at]
  const key = picked?.key
  useLayoutEffect(() => {
    const element = box.current
    if (!element || !picked) return
    const top = at * ROW_PX
    const isInSight = top >= element.scrollTop && top + ROW_PX <= element.scrollTop + element.clientHeight
    if (!isInSight) element.scrollTop = top - element.clientHeight / 2
    // The page around the list too, but not when the person has not picked anything yet.
    if (isPicked) document.getElementById(idOf(picked))?.scrollIntoView({ block: 'nearest' })
    // Not when rows are added or folded: only when another one is picked.
  }, [key])

  const first = Math.max(0, Math.floor(view.top / ROW_PX) - EXTRA)
  const end = Math.min(rows.length, Math.ceil((view.top + view.height) / ROW_PX) + EXTRA)
  const places = Array.from({ length: Math.max(0, end - first) }, (_, index) => first + index)
  // A screen reader reads the picked row, so it is always there.
  if (at >= 0 && !places.includes(at)) places.push(at)
  return (
    <div
      ref={(element) => {
        box.current = element
        if (typeof ref === 'function') ref(element)
        else if (ref) ref.current = element
      }}
      role="tree"
      aria-label="What happened"
      tabIndex={0}
      aria-activedescendant={at < 0 ? undefined : idOf(rows[at]!)}
      onKeyDown={onKeyDown}
      onScroll={measure}
      className="max-h-[70svh] min-h-40 overflow-y-auto overscroll-contain rounded-xl border bg-card/80 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div role="presentation" className="relative" style={{ height: rows.length * ROW_PX }}>
        {places.map((place) => {
          const row = rows[place]!
          return (
            <div
              key={row.key}
              id={idOf(row)}
              role="treeitem"
              aria-level={row.level}
              aria-selected={place === at}
              aria-expanded={row.kind === 'event' ? undefined : row.isOpen}
              onClick={() => (row.kind === 'fold' ? onToggle(row) : onPick(row))}
              style={{ top: place * ROW_PX, height: ROW_PX }}
              className={cn(
                'absolute inset-x-0 flex cursor-pointer items-center gap-2 border-l-2 border-transparent pr-3 pl-2 text-sm hover:bg-muted/60',
                // Not under the details, which cover the lower half of a small screen.
                'scroll-mb-4 max-lg:scroll-mb-[57svh]',
                row.kind === 'step' && 'border-t border-t-border/60 bg-muted/40 font-medium',
                row.level === 3 && 'pl-6',
                place === at && 'border-l-foreground bg-muted',
              )}
            >
              <Line row={row} start={start} onToggle={() => onToggle(row)} />
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Line({ row, start, onToggle }: { row: Row; start: string; onToggle: () => void }) {
  if (row.kind === 'event') {
    const { event } = row
    const hasFailed = isFailure(event)
    const Icon = iconOf(event)
    return (
      <>
        <Icon aria-hidden className={cn('size-4 shrink-0 text-muted-foreground', hasFailed && 'text-destructive')} />
        <span className={cn('min-w-0 flex-1 truncate', hasFailed && 'text-destructive')}>{textOf(event)}</span>
        <Time start={start} at={event.at} />
      </>
    )
  }
  const Chevron = row.isOpen ? ChevronDown : ChevronRight
  const chevron = (
    // For the mouse. With the keyboard, the arrows do it.
    <span
      aria-hidden
      className="-m-2 shrink-0 p-2 text-muted-foreground"
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
    >
      <Chevron className="size-4" />
    </span>
  )
  if (row.kind === 'fold') {
    return (
      <>
        {chevron}
        {row.fold.what === 'quiet' ? (
          <Eye aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <FlaskConical aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{foldText(row.fold)}</span>
        <Time start={start} at={row.fold.events[0]!.at} />
      </>
    )
  }
  if (row.kind === 'round') {
    return (
      <>
        {chevron}
        <span className="min-w-0 flex-1 truncate">
          Round {row.round.number}
          <span className={row.round.hasFailed ? 'text-destructive' : 'text-muted-foreground'}>: {row.round.text}</span>
        </span>
      </>
    )
  }
  const { title, step, failures } = row.section
  return (
    <>
      {chevron}
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {failures > 0 && <Badge variant="destructive">{counted(failures, 'failure')}</Badge>}
      {step && <StepStatusBadge status={step.status} />}
    </>
  )
}

const Time = ({ start, at }: { start: string; at: string }) => (
  <time dateTime={at} className="shrink-0 text-xs text-muted-foreground tabular-nums">
    {clock(start, at)}
  </time>
)
