// The Debug pages, without React: their filters, and the words for what the API says.
import {
  DEBUG_SESSION_STATUSES,
  DebugSessionListQuerySchema,
  EVIDENCE_SOURCES,
  type Confidence,
  type DebugSessionStatus,
  type DebugSessionSummary,
  type DebugTrigger,
  type Diagnosis,
  type EvidenceDetail,
  type EvidenceRef,
  type EvidenceSource,
  type FlakyTest,
  type NoAiReason,
  type RunStatus,
  type TestRun,
} from '@adlc/contracts'
import type { Choice } from '../../../../../components/ChoiceSelect.tsx'
import { day } from '../../../../../lib/format.ts'
import { queryOf } from '../../../../../lib/forms.ts'

// Filters

export interface DebugFilter {
  status: DebugSessionStatus | null
  /** The number of a story. */
  story: number | null
  mine: true | null
  /** The run the person came from. */
  run: string | null
}

/** The filter in the address. What the API would refuse counts as no filter. */
export function filterOf(params: Record<string, string | string[] | undefined>): DebugFilter {
  const { status, story, mine, runId } = DebugSessionListQuerySchema.shape
  return {
    status: status.safeParse(params.status).data ?? null,
    story: story.safeParse(params.story).data ?? null,
    mine: mine.safeParse(params.mine).data ? true : null,
    run: runId.safeParse(params.run).data ?? null,
  }
}
export const isFiltered = (filter: DebugFilter) => Object.values(filter).some((value) => value !== null)

export const pagePath = (projectKey: string, filter: DebugFilter) => `/projects/${projectKey}/debug${queryOf(filter)}`

/** Where the API answers it. `before`: the last session of the page before. */
export function apiPath(projectKey: string, filter: DebugFilter, before: string | null = null): `/${string}` {
  const { run, ...rest } = filter
  return `/projects/${projectKey}/debug/sessions${queryOf({ ...rest, runId: run, before })}`
}

// Words

export const STATUS_WORDS: Record<DebugSessionStatus, string> = {
  collecting: 'collecting evidence',
  diagnosing: 'looking for the cause',
  diagnosed: 'to look at',
  resolved: 'solved',
  dismissed: 'dismissed',
}
export const STATUS_CHOICES: Choice<DebugSessionStatus>[] = [
  { value: null, label: 'Any status' },
  ...DEBUG_SESSION_STATUSES.map((value) => ({ value, label: STATUS_WORDS[value] })),
]
export const isBusy = (status: DebugSessionStatus) => status === 'collecting' || status === 'diagnosing'
export const isClosed = (status: DebugSessionStatus) => status === 'resolved' || status === 'dismissed'

export const TRIGGER_WORDS: Record<DebugTrigger, string> = {
  tests_failed: 'Opened when tests failed',
  person: 'Opened by a person',
  agent: 'Opened by the coding agent',
}

export const CONFIDENCE_WORDS: Record<Confidence, string> = {
  high: 'high confidence',
  medium: 'medium confidence',
  low: 'low confidence',
}

export const SOURCE_WORDS: Record<EvidenceSource, string> = {
  test: 'test',
  request: 'request',
  console: 'browser console',
  log: 'server log',
  command: 'command',
  health: 'health check',
  change: 'changed file',
}

/** Where a piece of evidence comes from. Null when its text says that itself. */
export const sourceOf = ({ source, text }: Pick<EvidenceRef, 'source' | 'text'>) =>
  text.startsWith(SOURCE_WORDS[source]) ? null : SOURCE_WORDS[source]

export const NO_AI_WORDS: Record<NoAiReason, string> = {
  not_configured: 'No AI analysis: no AI provider is set up. The causes come from fixed rules.',
  not_allowed:
    'No AI analysis: this project does not send evidence to the AI provider. The causes come from fixed rules.',
  failed: 'No AI analysis: the AI provider did not answer. The causes come from fixed rules.',
}

/** What the session is about, in one line. */
export const titleOf = ({ failure, testRun, run }: Pick<DebugSessionSummary, 'failure' | 'testRun' | 'run'>) =>
  failure?.name ?? failure?.file ?? (testRun ? `${testRun.name} did not pass` : `A step of ${run.workflowName} failed`)

/** Such as "2 of 20 tests failed". */
export function resultOf({ passed, failed, skipped, broken, problem, exitCode }: TestRun): string {
  const total = passed + failed + skipped
  const files = broken > 0 && `${broken} ${broken === 1 ? 'file' : 'files'} could not be loaded`
  const tests = failed > 0 && `${failed} of ${total} ${total === 1 ? 'test' : 'tests'} failed`
  const parts = [tests, files].filter(Boolean)
  if (parts.length > 0) return parts.join(', ')
  if (problem) return 'There are no results'
  return exitCode === 0 && passed > 0 ? `${passed} ${passed === 1 ? 'test' : 'tests'} passed` : 'The tests did not pass'
}

/** Such as "failed in 3 of 20 runs on unchanged code, first on 2026-12-12". */
export const flakyText = ({ runs, failed, since }: FlakyTest) =>
  `failed in ${failed} of ${runs} ${runs === 1 ? 'run' : 'runs'} on unchanged code, first on ${day(since)}`

/** Why there is no text to show for a piece of evidence. Null when there is one. */
export function missingContent({ evidence, content, status }: EvidenceDetail): string | null {
  if (content !== null) return null
  if (status === 'withheld')
    return 'The content could hold secrets, so it was never stored. Only the line above is known.'
  if (status !== null) return 'The content was deleted at its end date. The line above is what is left of it.'
  return evidence.seq === null
    ? 'It has no more than the line above.'
    : 'Only the fact was recorded, without output. The line above is all of it.'
}

/** The sources of which there is no evidence, so that nobody takes silence for "nothing went wrong". */
export function silentSources({ timeline }: Pick<Diagnosis, 'timeline'>): string[] {
  const heard = new Set(timeline.map(({ source }) => source))
  return EVIDENCE_SOURCES.filter((source) => !heard.has(source)).map((source) => SOURCE_WORDS[source])
}

/** Why the tests cannot be run again from here. Null when they can. */
export function whyNotAgain(status: RunStatus, isOwnRun: boolean): string | null {
  if (!isOwnRun) return 'Only the person who started the run can run its tests again.'
  if (status === 'running' || status === 'awaiting_approval') return null
  return 'The run is over, so its tests cannot run again for it. Start a new run to try the fix.'
}
