// The values of the story form, and how they become what the API takes.
import { can, CreateStoryInputSchema, UpdateStoryInputSchema } from '@adlc/contracts'
import type {
  AcceptanceCriterion,
  Actor,
  CreateStoryInput,
  Story,
  StoryPriority,
  UpdateStoryInput,
} from '@adlc/contracts'

export interface StoryFormValues {
  title: string
  description: string
  acceptanceCriteria: AcceptanceCriterion[]
  priority: StoryPriority
  /** Separated by commas. */
  labels: string
  dueDate: string | null
  /** Only for a new story. Later it changes through transitions. */
  status: 'draft' | 'ready'
  isBlocked: boolean
  blockedReason: string
}

export type StoryFormErrors = Partial<Record<keyof StoryFormValues, string>>
export type StoryFormResult<T> = { input: T; errors?: never } | { input?: never; errors: StoryFormErrors }

/** One message per field: it says what is allowed, whatever is wrong. */
const MESSAGES: Record<keyof StoryFormValues, string> = {
  title: 'Give the story a title of up to 200 characters.',
  description: 'Use at most 10,000 characters.',
  acceptanceCriteria: 'Use at most 30 criteria of up to 500 characters each.',
  priority: 'Pick a priority.',
  labels: 'Use at most 10 labels of up to 32 characters each.',
  dueDate: 'Pick a date.',
  status: 'Pick draft or ready.',
  isBlocked: 'Say whether the story is blocked.',
  blockedReason: 'Use at most 500 characters.',
}

export const valuesOf = (story: Story | null, status: 'draft' | 'ready' = 'draft'): StoryFormValues => ({
  title: story?.title ?? '',
  description: story?.description ?? '',
  acceptanceCriteria: story?.acceptanceCriteria ?? [],
  priority: story?.priority ?? 'medium',
  labels: story?.labels.join(', ') ?? '',
  dueDate: story?.dueDate ?? null,
  status,
  isBlocked: story?.isBlocked ?? false,
  blockedReason: story?.blockedReason ?? '',
})

/** An assigned developer works on a story but does not redefine it: no title, priority, due date or criteria. */
export const mayRedefine = (actor: Actor) => can(actor, 'story.assign')

const labelsOf = (text: string) => text.split(',').filter((label) => label.trim() !== '')
const filled = ({ text }: AcceptanceCriterion) => text.trim() !== ''

function errorsOf(issues: readonly { path: readonly PropertyKey[] }[]): StoryFormErrors {
  const fields = issues.map(({ path }) => path[0]).filter((field): field is keyof StoryFormValues => field! in MESSAGES)
  return Object.fromEntries(fields.map((field) => [field, MESSAGES[field]]))
}

/** Criteria left empty are dropped. */
export function toCreateInput(values: StoryFormValues): StoryFormResult<CreateStoryInput> {
  const { title, description, priority, dueDate, status } = values
  const input: CreateStoryInput = {
    title,
    description,
    acceptanceCriteria: values.acceptanceCriteria.filter(filled).map(({ text }) => text),
    priority,
    labels: labelsOf(values.labels),
    dueDate,
    status,
  }
  const { error } = CreateStoryInputSchema.safeParse(input)
  return error ? { errors: errorsOf(error.issues) } : { input }
}

/** `version` is the one the edit started from. */
export function toUpdateInput(
  values: StoryFormValues,
  version: number,
  actor: Actor,
): StoryFormResult<UpdateStoryInput> {
  const { title, description, priority, dueDate, isBlocked, blockedReason } = values
  const input: UpdateStoryInput = {
    version,
    description,
    labels: labelsOf(values.labels),
    isBlocked,
    blockedReason: (isBlocked && blockedReason.trim()) || null,
    ...(mayRedefine(actor) && {
      title,
      priority,
      dueDate,
      acceptanceCriteria: values.acceptanceCriteria.filter(filled),
    }),
  }
  const { error } = UpdateStoryInputSchema.safeParse(input)
  return error ? { errors: errorsOf(error.issues) } : { input }
}
