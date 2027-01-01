// The timeline of a recording, without React: steps, the rounds of editing and testing inside a long one, what is folded
// away, and how to move through it.
import { inOrder, isAgentEdit, isFailure, isQuiet, type RunEvent, type RunStep } from '@adlc/contracts'
import { words } from '../../../../../lib/format.ts'
import { EVENTS, outcomeOf } from '../workflow/runs/[runId]/run.ts'

// Words

/** The tools that only look at something, and what one use of them did. */
const LOOKED: Record<string, string> = {
  Read: 'Read',
  NotebookRead: 'Read',
  Grep: 'Searched',
  Glob: 'Looked for files',
  // Of the coding agent of ADLC.
  read_file: 'Read',
  read_symbol: 'Read',
  search_files: 'Searched',
  glob_files: 'Looked for files',
}

const counted = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** What an event says, in one line. Agents wrote parts of it, so it is only ever shown as text. */
export function textOf(event: RunEvent): string {
  const { type, tool, path, summary, data } = event
  if (isAgentEdit(event)) return `${tool === 'Write' || tool === 'write_file' ? 'Wrote' : 'Changed'} ${path}`
  switch (type) {
    case 'tool.called': {
      const looked = tool === null ? undefined : LOOKED[tool]
      return looked
        ? [looked, path && (looked === 'Read' ? path : `in ${path}`)].filter(Boolean).join(' ')
        : used(event)
    }
    case 'tool.failed':
      return `${used(event)}, and it failed`
    case 'file.changed':
      return `Git: ${path} ${typeof data.change === 'string' ? words(data.change) : 'changed'}`
    case 'command.finished':
      return `${summary ?? 'A command'}: ${data.exitCode === null ? 'stopped before it ended' : `exit code ${String(data.exitCode)}`}`
    case 'test.finished':
      return `${summary ?? 'A test'}: ${String(data.result)}`
    case 'gate.evaluated':
      return data.pass === false ? 'Gate not passed' : 'Gate passed'
    case 'approval.decided':
      return data.approved === false ? 'Rejected' : 'Approved'
    case 'step.completed':
      return typeof data.status === 'string' ? `Step ended: ${words(data.status)}` : EVENTS[type]
    case 'skill.used':
      return [EVENTS[type], event.skill].filter(Boolean).join(': ')
    case 'log.captured':
      return [EVENTS[type], path].filter(Boolean).join(': ')
    case 'usage':
      return [`Asked ${summary ?? 'a model'}`, ...outcomeOf(event)].join(', ')
    case 'browser.console':
    case 'browser.request':
      return [EVENTS[type], summary, ...outcomeOf(event).slice(0, 1)].filter(Boolean).join(', ')
    default:
      return EVENTS[type]
  }
}
const used = ({ tool, path }: RunEvent) => [`Used ${tool ?? 'a tool'}`, path && `for ${path}`].filter(Boolean).join(' ')

/** How long after the start of the run it happened, such as 04:12 or 1:04:12. */
export function clock(start: string, at: string): string {
  const seconds = Math.max(0, Math.floor((Date.parse(at) - Date.parse(start)) / 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  const [hours, rest] = [Math.floor(seconds / 3600), seconds % 3600]
  return `${hours > 0 ? `${hours}:` : ''}${two(Math.floor(rest / 60))}:${two(rest % 60)}`
}

// What a person can look for

export const EVENT_KINDS = ['changes', 'commands', 'decisions', 'failures'] as const
export type EventKind = (typeof EVENT_KINDS)[number]
export const KIND_WORDS: Record<EventKind, string> = {
  changes: 'Changed files',
  commands: 'Commands and tests',
  decisions: 'Plans, approvals and gates',
  failures: 'Only what failed',
}
const isEdit = (event: RunEvent) => isAgentEdit(event) || event.type === 'file.changed'
const isCheck = ({ type }: RunEvent) => type === 'command.finished' || type === 'test.finished'
const IS_KIND: Record<EventKind, (event: RunEvent) => boolean> = {
  changes: isEdit,
  commands: isCheck,
  decisions: ({ type }) =>
    ['plan.submitted', 'approval.requested', 'approval.decided', 'gate.evaluated'].includes(type),
  failures: isFailure,
}

export interface Look {
  /** Words that all have to be in the event. */
  text: string
  kind: EventKind | null
}
export const NO_LOOK: Look = { text: '', kind: null }
const isLooking = ({ text, kind }: Look) => text.trim() !== '' || kind !== null

function matches(event: RunEvent, { text, kind }: Look): boolean {
  if (kind !== null && !IS_KIND[kind](event)) return false
  const parts = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return true
  const said = [textOf(event), event.summary, event.agentName, event.tool, event.path].join(' ').toLowerCase()
  return parts.every((part) => said.includes(part))
}

// The order of things

/** Events of a kind that only the number counts of, until someone opens them. */
export interface Fold {
  what: 'quiet' | 'passed'
  events: RunEvent[]
}
type Item = RunEvent | Fold
const isFold = (item: Item): item is Fold => 'what' in item

export interface Round {
  number: number
  /** The number of its first event. */
  seq: number
  /** Such as "2 changes, 3 tests failed". */
  text: string
  hasFailed: boolean
}

export interface Section {
  /** Null for what happened before the first step. */
  stepId: string | null
  title: string
  step: RunStep | null
  events: RunEvent[]
  failures: number
  parts: { round: Round | null; events: RunEvent[] }[]
}

/** Below this many events, rounds would only be in the way. */
const LONG_STEP = 30

/** The events by step, in the order in which the steps began. What belongs to no step stays where it happened. */
export function sectionsOf(events: readonly RunEvent[], steps: readonly RunStep[]): Section[] {
  const byId = new Map(steps.map((step) => [step.stepId, step]))
  const found = new Map<string | null, RunEvent[]>()
  let last: string | null = null
  for (const event of inOrder(events)) {
    const stepId: string | null = event.stepId ?? last
    const list = found.get(stepId)
    if (list) list.push(event)
    else found.set(stepId, [event])
    last = stepId
  }
  return [...found].map(([stepId, inStep]) => {
    const step = (stepId !== null && byId.get(stepId)) || null
    return {
      stepId,
      title: stepId === null ? 'Before the first step' : titleOf(step, steps) || inStep[0]!.summary || stepId,
      step,
      events: inStep,
      failures: inStep.filter(isFailure).length,
      parts: roundsOf(inStep),
    }
  })
}

const ORDINALS = ['', 'second', 'third', 'fourth', 'fifth']

/** What a step is called. When work was sent back, a step has the same name as the one before it. */
export function titleOf(step: RunStep | null, steps: readonly RunStep[]): string {
  if (!step) return ''
  const before = steps.filter(({ nodeId, seq }) => nodeId === step.nodeId && seq < step.seq).length
  const time = before === 0 ? '' : `, ${ORDINALS[before] ?? `${before + 1}th`} time`
  return `${step.label || step.nodeId}${time}`
}

/** A round begins with what led to a change after something was tried, and ends with the next try. */
function roundsOf(events: RunEvent[]): Section['parts'] {
  const starts: number[] = []
  let afterCheck = 0
  let isTried = true
  events.forEach((event, at) => {
    if (isCheck(event)) {
      isTried = true
      afterCheck = at + 1
    } else if (isAgentEdit(event) && isTried) {
      // What was done before the first change belongs to no round.
      starts.push(starts.length === 0 ? at : afterCheck)
      isTried = false
    }
  })
  if (events.length < LONG_STEP || starts.length < 2) return [{ round: null, events }]
  const parts: Section['parts'] = starts[0]! > 0 ? [{ round: null, events: events.slice(0, starts[0]) }] : []
  starts.forEach((start, at) => {
    const inRound = events.slice(start, starts[at + 1])
    parts.push({ round: { number: at + 1, seq: inRound[0]!.seq, ...aboutRound(inRound) }, events: inRound })
  })
  return parts
}

function aboutRound(events: RunEvent[]): Pick<Round, 'text' | 'hasFailed'> {
  const edits = events.filter(isAgentEdit).length
  const tests = events.filter(({ type }) => type === 'test.finished')
  const failedTests = tests.filter(isFailure).length
  const commands = events.filter(({ type }) => type === 'command.finished')
  const failedCommands = commands.filter(isFailure).length
  const parts = [counted(edits, 'change')]
  if (failedTests > 0) parts.push(`${counted(failedTests, 'test')} failed`)
  else if (tests.length > 0) parts.push('tests passed')
  else if (failedCommands > 0) parts.push(`${counted(failedCommands, 'command')} failed`)
  else if (commands.length > 0) parts.push(`${counted(commands.length, 'command')} worked`)
  return { text: parts.join(', '), hasFailed: failedTests > 0 || failedCommands > 0 }
}

/** Passed tests are counted too: a run of them says less than the one that failed. */
const foldOf = (event: RunEvent): Fold['what'] | null => {
  if (isQuiet(event)) return 'quiet'
  return event.type === 'test.finished' && !isFailure(event) ? 'passed' : null
}

function itemsOf(events: readonly RunEvent[]): Item[] {
  const items: Item[] = []
  for (const event of events) {
    const what = foldOf(event)
    const last = items.at(-1)
    if (what === null) items.push(event)
    else if (last && isFold(last) && last.what === what) last.events.push(event)
    else items.push({ what, events: [event] })
  }
  // A line that stands for one event says no less when it is that event.
  return items.map((item) => (isFold(item) && item.events.length === 1 ? item.events[0]! : item))
}

export function foldText({ what, events }: Fold): string {
  if (what === 'passed') {
    const skipped = events.filter(({ data }) => data.result === 'skipped').length
    const passed = events.length - skipped
    return [passed > 0 && `${counted(passed, 'test')} passed`, skipped > 0 && `${counted(skipped, 'test')} skipped`]
      .filter(Boolean)
      .join(', ')
  }
  const looked = events.filter(({ type, tool }) => type === 'tool.called' && tool !== null && tool in LOOKED).length
  const others = events.length - looked
  return [
    looked > 0 && counted(looked, 'read or search', 'reads and searches'),
    others > 0 && `${counted(others, 'other event')}`,
  ]
    .filter(Boolean)
    .join(', ')
}

// The rows of the page

export type Row = {
  /** The same for as long as the recording grows. */
  key: string
  level: 1 | 2 | 3
} & (
  | { kind: 'step'; section: Section; isOpen: boolean }
  | { kind: 'round'; round: Round; isOpen: boolean }
  | { kind: 'fold'; fold: Fold; isOpen: boolean }
  | { kind: 'event'; event: RunEvent; stepId: string | null }
)

const stepKey = (stepId: string | null) => `step ${stepId ?? ''}`
const eventKey = (seq: number) => `event ${seq}`

/** `turned`: the keys of the rows that are not as they are at first. Steps and rounds are open, and folds are closed. */
export function rowsOf(sections: readonly Section[], turned: ReadonlySet<string>, look: Look = NO_LOOK): Row[] {
  const rows: Row[] = []
  const looking = isLooking(look)
  for (const section of sections) {
    const { stepId } = section
    const seen = looking ? section.events.filter((event) => matches(event, look)) : section.events
    if (seen.length === 0) continue
    const key = stepKey(stepId)
    const isOpen = looking || !turned.has(key)
    rows.push({ key, level: 1, kind: 'step', section, isOpen })
    if (!isOpen) continue
    if (looking) {
      for (const event of seen) rows.push({ key: eventKey(event.seq), level: 2, kind: 'event', event, stepId })
      continue
    }
    for (const { round, events } of section.parts) {
      const level = round ? 3 : 2
      if (round) {
        const roundKey = `round ${round.seq}`
        const isRoundOpen = !turned.has(roundKey)
        rows.push({ key: roundKey, level: 2, kind: 'round', round, isOpen: isRoundOpen })
        if (!isRoundOpen) continue
      }
      for (const item of itemsOf(events)) {
        if (!isFold(item)) {
          rows.push({ key: eventKey(item.seq), level, kind: 'event', event: item, stepId })
          continue
        }
        const foldKey = `fold ${item.events[0]!.seq}`
        const isFoldOpen = turned.has(foldKey)
        rows.push({ key: foldKey, level, kind: 'fold', fold: item, isOpen: isFoldOpen })
        if (isFoldOpen) {
          for (const event of item.events)
            rows.push({ key: eventKey(event.seq), level: 3, kind: 'event', event, stepId })
        }
      }
    }
  }
  return rows
}

/** What has to be turned so that the event has a row of its own. Null when there is no such event. */
export function reveal(sections: readonly Section[], turned: ReadonlySet<string>, seq: number): Set<string> | null {
  const next = new Set(turned)
  for (const { stepId, parts } of sections) {
    const part = parts.find(({ events }) => events.some((event) => event.seq === seq))
    if (!part) continue
    next.delete(stepKey(stepId))
    if (part.round) next.delete(`round ${part.round.seq}`)
    const fold = itemsOf(part.events).find((item) => isFold(item) && item.events.some((event) => event.seq === seq))
    if (fold && isFold(fold)) next.add(`fold ${fold.events[0]!.seq}`)
    return next
  }
  return null
}

/** The place in the address: an event by its number, or a step by its id. */
export type Place = { seq: number; step?: never } | { step: string; seq?: never }
export const keyOf = (place: Place) => (place.seq === undefined ? stepKey(place.step) : eventKey(place.seq))

/** The number of the first event that a row stands for. */
export function seqOf(row: Row): number {
  if (row.kind === 'event') return row.event.seq
  if (row.kind === 'round') return row.round.seq
  return (row.kind === 'fold' ? row.fold : row.section).events[0]!.seq
}

/** The next failure after a row, and after the last one the first again. Null when nothing failed. */
export function nextFailure(sections: readonly Section[], row: Row | null): RunEvent | null {
  // By the place in the list, which is not always the order of the numbers.
  const all = sections.flatMap(({ events }) => events)
  const at = row ? all.findIndex(({ seq }) => seq === seqOf(row)) + (row.kind === 'event' ? 1 : 0) : 0
  return all.slice(at).find(isFailure) ?? all.find(isFailure) ?? null
}

/** Where a recording opens when the address names no place: at what a failed run failed with. */
export function startOf(sections: readonly Section[], hasFailed: boolean): number | null {
  if (!hasFailed) return null
  return sections.flatMap(({ events }) => events.filter(isFailure)).at(-1)?.seq ?? null
}

// What changed in a file

/** The part of the patch of a run that is about one file. Null when it is not in there. */
export function patchOf(patch: string, path: string): string | null {
  for (const part of patch.split(/^(?=diff --git )/m)) {
    const head = part.split(/^@@ /m)[0]!
    const names = [...head.matchAll(/^(?:---|\+\+\+|rename (?:from|to)) "?(?:[ab]\/)?(.+?)"?\s*$/gm)].map(
      ([, name]) => name!,
    )
    // Paths of events start at the open folder, those of a patch at the repository.
    if (names.some((name) => name === path || name.endsWith(`/${path}`))) return part.slice(head.length) || null
  }
  return null
}
