'use client'
// Plays a recording back: the timeline, how to move through it, and the details of one moment. It runs nothing.
import type { Project, RecordingAbout, RecordingInsights } from '@adlc/contracts'
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChoiceSelect } from '../../../../../../components/ChoiceSelect.tsx'
import { RowListSkeleton } from '../../../../../../components/RowList.tsx'
import { Button } from '../../../../../../components/ui/button.tsx'
import { Input } from '../../../../../../components/ui/input.tsx'
import { Label } from '../../../../../../components/ui/label.tsx'
import { cn } from '../../../../../../lib/utils.ts'
import { Problem } from '../../context/SearchView.tsx'
import type { PatternHelp } from '../PatternActions.tsx'
import { counted, isActive, recordingHref } from '../recordings.ts'
import {
  EVENT_KINDS,
  KIND_WORDS,
  keyOf,
  nextFailure,
  NO_LOOK,
  reveal,
  rowsOf,
  sectionsOf,
  startOf,
  type EventKind,
  type Look,
  type Place,
  type Row,
} from '../timeline.ts'
import { Details } from './Details.tsx'
import { Insights } from './Insights.tsx'
import { Timeline } from './Timeline.tsx'
import { useRecording } from './useRecording.ts'

const KINDS = [
  { value: null, label: 'Everything' },
  ...EVENT_KINDS.map((value) => ({ value, label: KIND_WORDS[value] })),
]

/** What is picked: an event or a step by its place, or a line that stands for several events by its key. */
type Picked = Place | { key: string; seq?: never; step?: never }

interface PlayerProps {
  project: Pick<Project, 'key' | 'settings'>
  about: RecordingAbout
  place: Place | null
  insights: RecordingInsights | null
  help: PatternHelp
}

export function Player({ project, about, place, insights, help }: PlayerProps) {
  const { run, steps } = about
  const { events, isComplete, problem, retry } = useRecording(project.key, run.id, about.events)
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set())
  const [look, setLook] = useState<Look>(NO_LOOK)
  /** Undefined until the person picks something: then the page opens where the address or the run says. */
  const [picked, setPicked] = useState<Picked | null | undefined>(place ?? undefined)
  const list = useRef<HTMLDivElement>(null)

  const sections = useMemo(() => sectionsOf(events, steps), [events, steps])
  const start = useMemo(() => {
    const seq = isComplete ? startOf(sections, run.status === 'failed') : null
    return seq === null ? null : { seq }
  }, [sections, isComplete, run.status])
  const now = picked === undefined ? start : picked
  // What is picked always has a row, whatever is folded away.
  const seq = now?.seq ?? null
  const shown = useMemo(
    () => (seq === null ? turned : (reveal(sections, turned, seq) ?? turned)),
    [sections, turned, seq],
  )
  const rows = useMemo(() => rowsOf(sections, shown, look), [sections, shown, look])
  const key = now === null ? null : 'key' in now ? now.key : keyOf(now)
  const at = useMemo(() => rows.findIndex((row) => row.key === key), [rows, key])
  const row = at < 0 ? null : rows[at]!
  // On a small screen the details cover the list, so they wait until something is picked.
  const isOpen = row !== null && picked !== undefined
  const isMissing = isComplete && row === null && now !== null && look.text === '' && look.kind === null

  function pick(next: Picked | null) {
    setPicked(next)
    if (next === null || !('key' in next)) {
      // The address of this moment, without loading the page again.
      window.history.replaceState(null, '', recordingHref(project.key, run.id, next ?? undefined))
    }
  }
  const pickRow = (next: Row | undefined) => next && pick(placeOfRow(next))

  function toggle(target: Row) {
    if (target.kind === 'event') return
    const next = new Set(shown)
    if (!next.delete(target.key)) next.add(target.key)
    setTurned(next)
    pickRow(target)
  }
  const move = (by: 1 | -1) => pickRow(at < 0 ? rows[by > 0 ? 0 : rows.length - 1] : rows[at + by])
  function toFailure() {
    const failure = nextFailure(sections, row)
    if (!failure) return
    setLook(NO_LOOK)
    pick({ seq: failure.seq })
  }

  /** Shows an event that something else on the page names. A search that hides it is cleared. */
  function show(seq: number) {
    const all = rowsOf(sections, reveal(sections, turned, seq) ?? turned, look)
    if (!all.some((each) => each.key === keyOf({ seq }))) setLook(NO_LOOK)
    pick({ seq })
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const act = {
      ArrowDown: () => move(1),
      ArrowUp: () => move(-1),
      Home: () => pickRow(rows[0]),
      End: () => pickRow(rows.at(-1)),
      Escape: () => pick(null),
      f: toFailure,
      ArrowRight: () => row && row.kind !== 'event' && !row.isOpen && toggle(row),
      ArrowLeft: () => {
        if (!row) return
        if (row.kind !== 'event' && row.isOpen) toggle(row)
        // To the row that this one is inside of.
        else pickRow(rows.slice(0, at).findLast(({ level }) => level < row.level))
      },
      ...(event.target === list.current && { Enter: () => row && toggle(row), ' ': () => row && toggle(row) }),
    }[event.key]
    if (!act) return
    event.preventDefault()
    act()
  }

  const failures = sections.reduce((sum, section) => sum + section.failures, 0)
  if (problem && events.length === 0) return <Problem problem={problem} retry={retry} />
  if (!isComplete && events.length === 0) return <RowListSkeleton label="Loading the recording" />
  if (events.length === 0) return <Said>{isActive(run) ? 'Nothing has happened yet.' : 'Nothing was recorded.'}</Said>
  return (
    <section aria-label="Timeline" className="min-w-0 space-y-3">
      {insights && <Insights project={project} about={about} insights={insights} help={help} onPick={show} />}
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-0 grow flex-col gap-2 sm:max-w-64">
          <Label htmlFor="recording-search">Search</Label>
          <Input
            id="recording-search"
            type="search"
            placeholder="A file, a command or a test"
            value={look.text}
            onChange={({ target }) => setLook({ ...look, text: target.value })}
          />
        </div>
        <ChoiceSelect<EventKind>
          id="recording-kind"
          label="Show"
          className="w-52"
          choices={KINDS}
          value={look.kind}
          onChange={(kind) => setLook({ ...look, kind })}
        />
        <div role="group" aria-label="Move" className="flex gap-2" onKeyDown={onKeyDown}>
          <Button variant="outline" disabled={rows.length === 0 || at === 0} onClick={() => move(-1)}>
            Back
          </Button>
          <Button variant="outline" disabled={rows.length === 0 || at === rows.length - 1} onClick={() => move(1)}>
            Next
          </Button>
          <Button variant="outline" disabled={failures === 0} onClick={toFailure}>
            Next failure
          </Button>
        </div>
      </div>
      <p role="status" className="text-xs text-muted-foreground tabular-nums">
        {counted(events.length, 'event')}, {failures === 0 ? 'no failures' : counted(failures, 'failure')}
        {!isComplete && !problem && '. Loading more...'}
        {isActive(run) && isComplete && '. New ones appear here while the run goes on'}
      </p>
      {problem && <Problem problem={problem} retry={retry} />}
      {isMissing && (
        <Said>The moment of this link is not in the recording. It could have been deleted with the evidence.</Said>
      )}
      <div
        className={cn(
          'grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]',
          // Room to scroll the last lines above the details.
          isOpen && 'max-lg:pb-[50svh]',
        )}
      >
        {rows.length === 0 ? (
          <Said>No event matches. Only names, paths and command lines are searched, not output.</Said>
        ) : (
          <Timeline
            ref={list}
            rows={rows}
            at={at}
            isPicked={picked !== undefined}
            start={run.startedAt ?? run.createdAt}
            onPick={pickRow}
            onToggle={toggle}
            onKeyDown={onKeyDown}
          />
        )}
        <aside
          aria-label="Details"
          className={cn(
            'min-w-0 rounded-xl border bg-card/80 p-4 max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-50',
            'max-lg:max-h-[55svh] max-lg:overflow-y-auto max-lg:rounded-b-none max-lg:bg-popover max-lg:shadow-lg',
            'max-lg:pb-[calc(1rem+env(safe-area-inset-bottom,0px))]',
            !isOpen && 'max-lg:hidden',
          )}
        >
          {row ? (
            <>
              <Button variant="outline" size="sm" className="float-right ml-2 lg:hidden" onClick={() => pick(null)}>
                Close
              </Button>
              <Details key={row.key} project={project} about={about} row={row} onPick={show} />
            </>
          ) : (
            <>
              <h4 className="text-base font-medium">Pick a line</h4>
              <Said>
                Its details show here. The arrow keys go to the next line and the one before, and F to the next failure.
              </Said>
            </>
          )}
        </aside>
      </div>
    </section>
  )
}

function placeOfRow(row: Row): Picked {
  if (row.kind === 'event') return { seq: row.event.seq }
  return row.kind === 'step' && row.section.stepId !== null ? { step: row.section.stepId } : { key: row.key }
}

const Said = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>
