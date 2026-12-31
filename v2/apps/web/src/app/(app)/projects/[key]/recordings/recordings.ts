// The Recordings pages, without React: their addresses and filters, and the words for what the API says.
import {
  RecordingListQuerySchema,
  RUN_STATUSES,
  type RecordingAbout,
  type RecordingCompleteness,
  type RecordingSummary,
  type Run,
  type RunStatus,
  type RunStep,
} from '@adlc/contracts'
import type { Choice } from '../../../../../components/ChoiceSelect.tsx'
import { day, duration, words } from '../../../../../lib/format.ts'
import { queryOf } from '../../../../../lib/forms.ts'
import { harnessName, KNOWN_HARNESSES } from '../../../../../lib/harnesses.ts'
import type { Place } from './timeline.ts'

type Search = Record<string, string | string[] | undefined>

export const counted = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

// Filters

export interface RecordingFilter {
  /** The number of a story. */
  story: number | null
  /** The id of a coding agent. */
  agent: string | null
  workflow: string | null
  result: RunStatus | null
  /** A part of the path of a changed file. */
  file: string | null
  failedCommand: true | null
}
export const NO_FILTER: RecordingFilter = {
  story: null,
  agent: null,
  workflow: null,
  result: null,
  file: null,
  failedCommand: null,
}

/** The filter in the address. What the API would refuse counts as no filter. */
export function filterOf(search: Search): RecordingFilter {
  const { story, agent, workflow, result, file, failedCommand } = RecordingListQuerySchema.shape
  return {
    story: story.safeParse(search.story).data ?? null,
    agent: agent.safeParse(search.agent).data ?? null,
    workflow: workflow.safeParse(search.workflow).data ?? null,
    result: result.safeParse(search.result).data ?? null,
    file: file.safeParse(search.file).data ?? null,
    failedCommand: failedCommand.safeParse(search.failedCommand).data ? true : null,
  }
}
export const isFiltered = (filter: RecordingFilter) => Object.values(filter).some((value) => value !== null)

export const RESULT_CHOICES: Choice<RunStatus>[] = [
  { value: null, label: 'Any result' },
  ...RUN_STATUSES.map((value) => ({ value, label: words(value) })),
]
/** `now`: the agent that is picked, which can be one that is not known by name. */
export const agentChoices = (now: string | null): Choice[] => [
  { value: null, label: 'Any agent' },
  ...[...new Set([...Object.keys(KNOWN_HARNESSES), ...(now === null ? [] : [now])])].map((value) => ({
    value,
    label: harnessName(value),
  })),
]
export const workflowChoices = (names: readonly string[]): Choice[] => [
  { value: null, label: 'Any workflow' },
  ...names.map((value) => ({ value, label: value })),
]

// Addresses

export const listHref = (projectKey: string, filter: Partial<RecordingFilter> = {}) =>
  `/projects/${projectKey}/recordings${queryOf(filter)}`

/** Where the API answers it. `before`: the last recording of the page before. */
export const listPath = (projectKey: string, filter: Partial<RecordingFilter>, before: string | null = null) =>
  `/projects/${projectKey}/recordings${queryOf({ ...filter, before })}` as const

/** A recording, opened at a place of it. */
export const recordingHref = (projectKey: string, runId: string, place?: Place) =>
  `/projects/${projectKey}/recordings/${runId}${queryOf({ at: place?.seq ?? null, step: place?.step ?? null })}`

/** Without `b`, the page asks for it. */
export const compareHref = (projectKey: string, a: string, b: string | null = null) =>
  `/projects/${projectKey}/recordings/compare${queryOf({ a, b })}`

/** The place that the address names. Null for none, or one that cannot be. */
export function placeOf({ at, step }: Search): Place | null {
  if (typeof at === 'string' && /^\d{1,9}$/.test(at)) return { seq: Number(at) }
  return typeof step === 'string' && step !== '' ? { step } : null
}

// Words

type About = Pick<RecordingSummary, 'run' | 'story'>

/** What a run was for, in one line. */
export const titleOf = ({ run, story }: About) =>
  story ? `${story.key} ${story.title}` : (run.prompt?.trim().split('\n')[0] ?? run.workflowName)

const ACTIVE: ReadonlySet<RunStatus> = new Set(['requested', 'queued', 'running', 'awaiting_approval'])
export const isActive = ({ status }: Pick<Run, 'status'>) => ACTIVE.has(status)

export const agentsOf = ({ agents }: RecordingCompleteness) =>
  agents.map(({ harness }) => harnessName(harness)).join(', ') || 'No coding agent'

/** What a row of the list and the head of a recording say beside the title. */
export function factsOf({ run, attempts, events, completeness }: RecordingSummary): string[] {
  const { startedAt, finishedAt } = run
  return [
    run.workflowName,
    agentsOf(completeness),
    ...(startedAt && finishedAt ? [`took ${duration(startedAt, finishedAt)}`] : []),
    counted(events, 'event'),
    ...(attempts > 1 ? [`work was sent back ${attempts === 2 ? 'once' : `${attempts - 1} times`}`] : []),
  ]
}

/** What is missing in a recording, and why. What was never told, paused or deleted are different things. */
export function gapsOf({ agents, capture, pauses, isDeleted, expired }: RecordingCompleteness): string[] {
  const silent = agents.filter(({ reportsTools }) => !reportsTools).map(({ harness }) => harnessName(harness))
  return [
    ...(silent.length > 0
      ? [
          `${silent.join(' and ')} ${silent.length === 1 ? 'does' : 'do'} not report tools and commands. ` +
            'Of its steps you see the changed files, and what the platform did.',
        ]
      : []),
    ...(pauses > 0
      ? [
          `The recording was paused ${pauses === 1 ? 'once' : `${pauses} times`}. ` +
            'What happened in the meantime was not recorded.',
        ]
      : []),
    ...(isDeleted
      ? [
          'The evidence of this run was deleted. What the platform itself noted, such as steps and approvals, is still here.',
        ]
      : []),
    ...(!isDeleted && expired > 0
      ? [`${counted(expired, 'output was', 'outputs were')} deleted at the end date. The events are still here.`]
      : []),
    ...(!isDeleted && capture === 'basic'
      ? ['Only facts were recorded, without command lines and output. An owner can change that in the settings.']
      : []),
  ]
}
/** The same for a row of the list, in a few words. */
export function gapWords({ agents, pauses, isDeleted }: RecordingCompleteness): string[] {
  return [
    ...(agents.some(({ reportsTools }) => !reportsTools) ? ['tools not reported'] : []),
    ...(pauses > 0 ? ['paused'] : []),
    ...(isDeleted ? ['evidence deleted'] : []),
  ]
}

// Trying again

export type RetryChance =
  | { until: string; why?: never }
  | { why: string; until?: never; /** Whether a whole new run can help. */ fromStart: boolean }

/** Whether a run can start again at a step, and why not. Null for a step that no agent does. */
export function retryChance(
  step: RunStep,
  about: Pick<RecordingAbout, 'run' | 'saved' | 'canRetry'>,
  now = new Date(),
): RetryChance | null {
  if (step.kind !== 'agent') return null
  if (!about.canRetry)
    return { why: 'You may not start a run on this work, so you cannot try again.', fromStart: false }
  if (isActive(about.run)) {
    return { why: 'This run is still going on. You can try again from a step when it is over.', fromStart: false }
  }
  if (step.takenFromRunId) {
    return { why: 'This run did not do the step itself. Try again from the run that did.', fromStart: false }
  }
  const saved = about.saved.find(({ stepId }) => stepId === step.stepId)
  if (!saved) {
    return {
      why:
        'The files of this step were not saved when it began. That needs a git repository with a commit, and the VS Code ' +
        'extension.',
      fromStart: true,
    }
  }
  return Date.parse(saved.until) <= now.getTime()
    ? { why: `The files of this step were kept until ${day(saved.until)}, and are deleted now.`, fromStart: true }
    : { until: saved.until }
}

/** What a person has to know before they go back to a step. */
export const NOT_RESTORED =
  'Databases, services, installed packages and files that git ignores, such as .env, stay as they are now.'
