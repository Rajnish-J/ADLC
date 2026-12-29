// The Context page, without React: its address, what it says about pieces and relations, and the numbers of its health.
import {
  can,
  CODE_EDGE_KINDS,
  CodeNeighboursQuerySchema,
  CodeSearchQuerySchema,
  CONTEXT_BUDGET_DEFAULT,
  CONTEXT_BUDGET_MAX,
  CONTEXT_BUDGET_MIN,
  CONTEXT_TASK_MAX,
  ContextSettingsSchema,
  MakeContextInputSchema,
  type Actor,
  type CodeEdgeKind,
  type CodeIndexJob,
  type CodeLanguage,
  type CodeNeighbour,
  type CodePiece,
  type CodeProblem,
  type ContextChoice,
  type ContextGroup,
  type ContextPackage,
  type ContextPiece,
  type ContextPurpose,
  type ContextQualityWeek,
  type ContextSettings,
  type ContextStatus,
  type ContextUse,
  type MakeContextInput,
  type Story,
} from '@adlc/contracts'
import { z } from 'zod'
import type { Choice } from '../../../../../components/ChoiceSelect.tsx'
import { errorsOf, queryOf, type FormResult } from '../../../../../lib/forms.ts'
import { codeHref } from '../code/code.ts'

// The address

export const VIEWS = [
  { view: 'try', label: 'Try it' },
  { view: 'search', label: 'Search' },
  { view: 'map', label: 'Map' },
  { view: 'health', label: 'Health' },
] as const
export type ContextView = (typeof VIEWS)[number]['view']

/** What is not given is null. */
export interface ContextPlace {
  view: ContextView
  /** The number of the story to try. */
  story: number | null
  /** The package to show. */
  package: string | null
  /** The run the person came from. */
  run: string | null
  q: string | null
  /** The file in the middle of the map. */
  path: string | null
  symbol: string | null
}

/** What the API would refuse counts as not given. */
export function placeOf(params: Record<string, string | string[] | undefined>): ContextPlace {
  const { path, symbol } = CodeNeighboursQuerySchema.shape
  const file = path.safeParse(params.path).data ?? null
  return {
    view: VIEWS.find(({ view }) => view === params.view)?.view ?? 'try',
    story: z.coerce.number().int().positive().safeParse(params.story).data ?? null,
    package: z.uuid().safeParse(params.package).data ?? null,
    run: z.uuid().safeParse(params.run).data ?? null,
    q: CodeSearchQuerySchema.shape.q.safeParse(params.q).data ?? null,
    path: file,
    symbol: file ? (symbol.safeParse(params.symbol).data ?? null) : null,
  }
}

export const contextHref = (projectKey: string, { view = 'try', ...place }: Partial<ContextPlace>) => {
  const given = Object.fromEntries(Object.entries(place).map(([name, value]) => [name, value ?? null]))
  return `/projects/${projectKey}/context${queryOf({ view: view === 'try' ? null : view, ...given })}` as const
}

/** The code browser at these lines. It says so when the file has changed since `commitSha`. */
export const placeHref = (
  projectKey: string,
  { branch, commitSha }: Pick<ContextPackage, 'branch' | 'commitSha'>,
  place: { path: string; blobSha: string; startLine?: number; endLine?: number },
) =>
  codeHref(projectKey, {
    branch,
    path: place.path,
    lines: place.startLine ? { start: place.startLine, end: place.endLine ?? place.startLine } : null,
    seen: { blob: place.blobSha, commit: commitSha },
  })

/** Such as `src/pay.ts:20-88`. */
export const placeText = ({ path, startLine, endLine }: { path: string; startLine: number; endLine: number }) =>
  `${path}:${startLine}${endLine === startLine ? '' : `-${endLine}`}`

// The index

/** Whether there is anything to search. */
export const isIndexed = ({ branches }: ContextStatus) => branches.some(({ indexedSha }) => indexedSha !== null)

export const isBusy = ({ jobs }: Pick<ContextStatus, 'jobs'>) =>
  jobs.some(({ status }) => status === 'queued' || status === 'running')

/** The job whose numbers are those of the index of the default branch. Null when it is too long ago to be listed. */
export function lastBuilt({ branches, jobs }: Pick<ContextStatus, 'branches' | 'jobs'>): CodeIndexJob | null {
  const name = branches.find(({ isDefault }) => isDefault)?.name
  return jobs.find((job) => job.branch === name && job.status === 'succeeded' && job.stats) ?? null
}

/** Why the default branch is not in the index as it should be. Null when it is, or when a job is on it. */
export function indexFailure(status: Pick<ContextStatus, 'branches' | 'jobs'>): string | null {
  const name = status.branches.find(({ isDefault }) => isDefault)?.name
  const last = status.jobs.find(({ branch }) => branch === name)
  return last?.status === 'failed' ? (last.error ?? 'The code could not be read.') : null
}

export const LANGUAGES: Record<CodeLanguage, string> = {
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  python: 'Python',
  sql: 'SQL',
}
export const PROBLEMS: Record<CodeProblem['problem'], string> = {
  too_large: 'larger than 256 KB',
  syntax_error: 'has a syntax error, so a part of it may be missing',
  failed: 'could not be read as code',
}

export const number = (value: number) => value.toLocaleString('en-US')
export const counted = (count: number, one: string, many = `${one}s`) => `${number(count)} ${count === 1 ? one : many}`

// Trying it

export const PURPOSES: (Choice<ContextPurpose> & { value: ContextPurpose })[] = [
  { value: 'plan', label: 'Planning' },
  { value: 'implement', label: 'Implementing' },
  { value: 'review', label: 'Reviewing' },
]
export const purposeText = (purpose: ContextPurpose) =>
  PURPOSES.find(({ value }) => value === purpose)!.label.toLowerCase()

/** The sizes to choose from. The project has its own, and a package can have been made with another. */
export function budgetChoices(ofProject: number, chosen: number): Choice[] {
  const sizes = [...new Set([4_000, CONTEXT_BUDGET_DEFAULT, 16_000, CONTEXT_BUDGET_MAX, ofProject, chosen])]
  return sizes
    .sort((a, b) => a - b)
    .map((size) => ({
      value: String(size),
      label: `${number(size)} tokens${size === ofProject ? ' (this project)' : ''}`,
    }))
}

export type StoryRef = Pick<Story, 'id' | 'number' | 'key' | 'title' | 'assignee'>
export const storyRef = ({ id, number, key, title, assignee }: Story): StoryRef => ({
  id,
  number,
  key,
  title,
  assignee,
})

/** What a story says, as a run gives it to its first step. */
export const taskOfStory = ({ title, description, acceptanceCriteria }: Story) =>
  [title, description, acceptanceCriteria.map(({ text }) => `- ${text}`).join('\n')]
    .filter((part) => part.trim())
    .join('\n\n')
    .slice(0, CONTEXT_TASK_MAX)

export interface TryValues {
  task: string
  purpose: ContextPurpose
  budget: number
}

export function toMakeInput(values: TryValues, storyId: string | null): FormResult<TryValues, MakeContextInput> {
  const input = MakeContextInputSchema.safeParse({ ...values, ...(storyId && { storyId }) })
  return input.success
    ? { input: input.data }
    : {
        errors: errorsOf(input.error.issues, {
          task: `Describe the task, in up to ${number(CONTEXT_TASK_MAX)} characters.`,
          purpose: 'Choose what the step does.',
          budget: 'Choose a size.',
        }),
      }
}

// A package

export const GROUPS: Record<ContextGroup, { title: string; about: string }> = {
  change: { title: 'Change here, most likely', about: 'Code that fits the task best.' },
  know: { title: 'Know about', about: 'Code around it: what it uses, and what uses it.' },
  tests: { title: 'Tests', about: 'Tests of the code above.' },
  decisions: { title: 'Decisions', about: 'What the memory of the project says about it.' },
}

/** A piece with its place in the package, which is also the place of its text and of its use. */
export interface PlacedPiece {
  piece: ContextPiece
  at: number
}
/** The groups that have pieces, each in the order of the package. */
export function byGroup(pieces: readonly ContextPiece[]): { group: ContextGroup; pieces: PlacedPiece[] }[] {
  const placed = pieces.map((piece, at) => ({ piece, at }))
  return (Object.keys(GROUPS) as ContextGroup[])
    .map((group) => ({ group, pieces: placed.filter(({ piece }) => piece.group === group) }))
    .filter(({ pieces }) => pieces.length > 0)
}

export const USES: Record<ContextUse, string> = {
  changed: 'changed by the step',
  opened: 'opened by the step',
  not_opened: 'not opened',
  not_known: 'use not known',
}

/** What was chosen for the place of a piece: for its symbol, or else for its whole file. */
export const choiceFor = (choices: readonly ContextChoice[], { path, symbol }: CodePiece): ContextChoice | null =>
  choices.find((choice) => choice.path === path && choice.symbol === (symbol ?? '')) ??
  choices.find((choice) => choice.path === path && choice.symbol === '') ??
  null

export const mayChoose = (actor: Actor, story: StoryRef | null) =>
  story !== null && can(actor, 'story.edit', { ownerId: story.assignee?.id ?? null })

// The map

type Direction = CodeNeighbour['direction']
const RELATIONS: Record<CodeEdgeKind, Record<Direction, string>> = {
  calls: { in: 'Called by', out: 'Calls' },
  imports: { in: 'Imported by', out: 'Imports' },
  tests: { in: 'Tested by', out: 'Tests' },
  routes_to: { in: 'Handles the route', out: 'Leads to' },
  uses_table: { in: 'Table used by', out: 'Uses the table' },
  changes_with: { in: 'Often changes with', out: 'Often changes with' },
}
export const relationText = ({ kind, direction }: Pick<CodeNeighbour, 'kind' | 'direction'>) =>
  RELATIONS[kind][direction]

export interface Relation {
  title: string
  /** On the map: what uses it at the left, what it uses at the right, and what changes with it below. */
  side: 'left' | 'right' | 'below'
  neighbours: CodeNeighbour[]
}
/** The relations with their neighbours, those of the left first. */
export function relationsOf(neighbours: readonly CodeNeighbour[]): Relation[] {
  const all = (['in', 'out'] as const).flatMap((direction) =>
    CODE_EDGE_KINDS.filter((kind) => kind !== 'changes_with').map((kind): Relation => ({
      title: relationText({ kind, direction }),
      side: direction === 'in' ? 'left' : 'right',
      neighbours: neighbours.filter((one) => one.kind === kind && one.direction === direction),
    })),
  )
  const together = neighbours.filter(({ kind }) => kind === 'changes_with')
  return [...all, { title: 'Often changes with', side: 'below' as const, neighbours: together }].filter(
    (relation) => relation.neighbours.length > 0,
  )
}

/** A name that fits a box of the map. The end says more than the start. */
export const shortened = (text: string, max: number) => (text.length <= max ? text : `…${text.slice(1 - max)}`)

// Health

/** A share in percent. Null when there is nothing it could be a share of. */
export const percent = (part: number, whole: number) => (whole === 0 ? null : Math.round((100 * part) / whole))

/** All weeks as one. */
export const totalOf = (weeks: readonly ContextQualityWeek[]): Omit<ContextQualityWeek, 'week'> =>
  weeks.reduce(
    (sum, week) => ({
      steps: sum.steps + week.steps,
      without: sum.without + week.without,
      changed: {
        files: sum.changed.files + week.changed.files,
        found: sum.changed.found + week.changed.found,
      },
      given: {
        steps: sum.given.steps + week.given.steps,
        files: sum.given.files + week.given.files,
        used: sum.given.used + week.given.used,
      },
      notKnown: sum.notKnown + week.notKnown,
    }),
    { steps: 0, without: 0, changed: { files: 0, found: 0 }, given: { steps: 0, files: 0, used: 0 }, notKnown: 0 },
  )

/** The settings as they are typed. */
export interface SettingsValues {
  enabled: boolean
  embeddings: boolean
  budget: string
  /** One folder in each line. */
  exclude: string
}
export const settingsValues = ({ enabled, embeddings, budget, exclude }: ContextSettings): SettingsValues => ({
  enabled,
  embeddings,
  budget: String(budget),
  exclude: exclude.join('\n'),
})

export function toSettings(values: SettingsValues): FormResult<SettingsValues, ContextSettings> {
  const exclude = values.exclude
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const budget = values.budget.trim() === '' ? NaN : Number(values.budget)
  const input = ContextSettingsSchema.safeParse({ ...values, budget, exclude })
  return input.success
    ? { input: input.data }
    : {
        errors: errorsOf(input.error.issues, {
          enabled: '',
          embeddings: '',
          budget: `Give a whole number from ${number(CONTEXT_BUDGET_MIN)} to ${number(CONTEXT_BUDGET_MAX)}.`,
          exclude: 'Give up to 50 folders, one in each line, such as src/generated.',
        }),
      }
}
