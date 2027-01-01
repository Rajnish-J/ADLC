// The memory of a project, without React: its filters, who may do what, and the values of its form.
import {
  can,
  CreateMemoryInputSchema,
  MAX_MEMORY_SEARCH_RESULTS,
  MEMORY_KINDS,
  MEMORY_STATUSES,
  MemorySearchInputSchema,
  type Actor,
  type CreateMemoryInput,
  type MemoryItem,
  type MemoryKind,
  type MemoryScope,
  type MemoryStatus,
  type Story,
  type UpdateMemoryInput,
} from '@adlc/contracts'
import type { Choice } from '../../../../../components/ChoiceSelect.tsx'
import { changedOnly, errorsOf, listOf, queryOf, type FormResult } from '../../../../../lib/forms.ts'

// Views

export type MemoryView = 'mine' | 'insights' | null
/** The memory of the team, what assistants remember for the person who looks, and where all of it comes from. */
export const MEMORY_VIEWS: readonly { value: MemoryView; label: string }[] = [
  { value: null, label: 'Project' },
  { value: 'mine', label: 'Yours' },
  { value: 'insights', label: 'Insights' },
]
export const viewOf = ({ view }: Record<string, string | string[] | undefined>): MemoryView =>
  MEMORY_VIEWS.find(({ value }) => value === view)?.value ?? null

// Filters

/** Named as in the query of the API. */
export interface MemoryFilter {
  q: string | null
  scope: MemoryScope | null
  kind: MemoryKind | null
  /** Accepted and proposed items when null. */
  status: MemoryStatus | null
}
export const NO_FILTER: MemoryFilter = { q: null, scope: null, kind: null, status: null }

/** The filter in the address. What the API would refuse counts as no filter. */
export function filterOf(params: Record<string, string | string[] | undefined>): MemoryFilter {
  const { q, scope, kind, status } = MemorySearchInputSchema.shape
  return {
    q: q.safeParse(params.q).data ?? null,
    scope: scope.safeParse(params.scope).data ?? null,
    kind: kind.safeParse(params.kind).data ?? null,
    status: status.safeParse(params.status).data ?? null,
  }
}
export const isFiltered = (filter: MemoryFilter) => Object.values(filter).some((value) => value !== null)

/** Neither the list nor the search of the API gives more. */
export const MAX_SHOWN = MAX_MEMORY_SEARCH_RESULTS

/** Where the API answers it. */
export const apiPath = (projectKey: string, filter: MemoryFilter): `/${string}` =>
  filter.q === null
    ? `/projects/${projectKey}/memory${queryOf(filter)}`
    : `/projects/${projectKey}/memory/search${queryOf({ ...filter, limit: MAX_SHOWN })}`

export const SCOPE_CHOICES: Choice<MemoryScope>[] = [
  { value: null, label: 'Any scope' },
  { value: 'project', label: 'project' },
  { value: 'story', label: 'story' },
]
export const KIND_CHOICES: Choice<MemoryKind>[] = [
  { value: null, label: 'Any kind' },
  ...MEMORY_KINDS.map((value) => ({ value, label: value })),
]
export const STATUS_CHOICES: Choice<MemoryStatus>[] = [
  { value: null, label: 'Accepted and proposed' },
  ...MEMORY_STATUSES.map((value) => ({ value, label: value })),
]

// Permissions

export type StoryRef = Pick<Story, 'id' | 'number' | 'key' | 'title' | 'assignee'>

export interface Controls {
  edit: boolean
  pin: boolean
  decide: boolean
  archive: boolean
}

/** What the actor may do with an item. `story` is the one it belongs to, null when that was deleted. */
export function controlsOf(
  actor: Actor,
  { scope, status }: Pick<MemoryItem, 'scope' | 'status'>,
  story: Pick<StoryRef, 'assignee'> | null,
): Controls {
  const curates = can(actor, 'memory.curate')
  const writes = scope === 'project' ? curates : can(actor, 'memory.write', { ownerId: story?.assignee?.id ?? null })
  const open = status !== 'archived'
  return {
    edit: writes && open,
    pin: writes && open && scope === 'project',
    decide: curates && status === 'proposed',
    archive: writes && open,
  }
}

/** The stories the actor may write about. */
export const writableStories = <T extends Pick<StoryRef, 'assignee'>>(actor: Actor, stories: readonly T[]): T[] =>
  stories.filter(({ assignee }) => can(actor, 'memory.write', { ownerId: assignee?.id ?? null }))

/** The scopes the actor may write in. Empty when they may write nothing. */
export const writableScopes = (actor: Actor, stories: readonly StoryRef[]): MemoryScope[] => [
  ...(can(actor, 'memory.curate') ? (['project'] as const) : []),
  ...(writableStories(actor, stories).length > 0 ? (['story'] as const) : []),
]

// The form

export interface MemoryFormValues {
  scope: MemoryScope
  storyId: string | null
  kind: MemoryKind
  title: string
  content: string
  /** Separated by commas. */
  tags: string
  pinned: boolean
}

const MESSAGES: Record<keyof MemoryFormValues, string> = {
  scope: 'Pick a scope.',
  storyId: 'Pick a story from the list.',
  kind: 'Pick a kind.',
  title: 'Give it a title of up to 200 characters.',
  content: 'Use at most 20,000 characters.',
  tags: 'Use at most 10 tags of up to 40 characters each.',
  pinned: 'Only a project item can be pinned.',
}

export const valuesOf = (item: MemoryItem | null, scope: MemoryScope = 'project'): MemoryFormValues => ({
  scope: item?.scope ?? scope,
  storyId: item?.storyId ?? null,
  kind: item?.kind ?? 'note',
  title: item?.title ?? '',
  content: item?.content ?? '',
  tags: item?.tags.join(', ') ?? '',
  pinned: item?.pinned ?? false,
})

export function toCreateInput(values: MemoryFormValues): FormResult<MemoryFormValues, CreateMemoryInput> {
  const { scope, storyId, kind, title, content, tags, pinned } = values
  const { data, error } = CreateMemoryInputSchema.safeParse({
    scope,
    ...(scope === 'story' && storyId && { storyId }),
    kind,
    title,
    content,
    tags: listOf(tags),
    pinned: scope === 'project' && pinned,
  })
  return error ? { errors: errorsOf(error.issues, MESSAGES) } : { input: data }
}

/** Only what changed compared to `item`. Empty when nothing did. The scope and story stay. */
export function toUpdateInput(
  values: MemoryFormValues,
  item: MemoryItem,
): FormResult<MemoryFormValues, UpdateMemoryInput> {
  // As a project item: the story of a story item can be gone, and only the text is of interest here.
  const { input, errors } = toCreateInput({ ...values, scope: 'project' })
  if (errors) return { errors }
  const { kind, title, content, tags, pinned } = input
  return { input: changedOnly({ kind, title, content, tags, ...(item.scope === 'project' && { pinned }) }, item) }
}
