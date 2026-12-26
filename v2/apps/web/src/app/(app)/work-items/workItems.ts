// My stories and tasks, without React: the filters in the address, and what they let through.
import {
  STORY_PRIORITIES,
  STORY_STATUSES,
  StoryPrioritySchema,
  StoryStatusSchema,
  type MyTask,
  type Story,
  type StoryPriority,
  type StoryStatus,
} from '@adlc/contracts'
import type { Choice } from '../../../components/ChoiceSelect.tsx'
import { words } from '../../../lib/format.ts'
import { queryOf } from '../../../lib/forms.ts'

export interface WorkFilter {
  /** The key of a project. */
  project: string | null
  /** Of stories. Tasks have other ones. */
  status: StoryStatus | null
  /** Of stories. Tasks have none. */
  priority: StoryPriority | null
  /** Whether finished work shows too. */
  done: boolean
}
export const NO_FILTER: WorkFilter = { project: null, status: null, priority: null, done: false }

/** A project the person has no work in, like any other unknown value, counts as no filter. */
export function filterOf(
  params: Record<string, string | string[] | undefined>,
  projects: readonly string[],
): WorkFilter {
  const { project, status, priority, done } = params
  return {
    project: projects.find((key) => key === project) ?? null,
    status: StoryStatusSchema.safeParse(status).data ?? null,
    priority: StoryPrioritySchema.safeParse(priority).data ?? null,
    done: done === 'true',
  }
}
export const isFiltered = ({ project, status, priority }: WorkFilter) =>
  project !== null || status !== null || priority !== null
export const workItemsHref = ({ done, ...filter }: WorkFilter) =>
  `/work-items${queryOf({ ...filter, done: done || null })}`

export const projectKeyOf = ({ key, number }: Pick<Story, 'key' | 'number'>) => key.slice(0, -`-${number}`.length)

export const projectsOf = (stories: readonly Story[], tasks: readonly MyTask[]): string[] =>
  [...new Set([...stories.map(projectKeyOf), ...tasks.map(({ projectKey }) => projectKey)])].sort()

/** The stories to show by status, without empty groups. A status that is asked for shows, done or not. */
export function storyGroups(stories: readonly Story[], { project, status, priority, done }: WorkFilter) {
  const shown = stories.filter(
    (story) =>
      (project === null || projectKeyOf(story) === project) &&
      (priority === null || story.priority === priority) &&
      (status === null ? done || story.status !== 'done' : story.status === status),
  )
  return STORY_STATUSES.map((status) => ({ status, stories: shown.filter((story) => story.status === status) })).filter(
    ({ stories }) => stories.length > 0,
  )
}

export const tasksToShow = (tasks: readonly MyTask[], { project, done }: WorkFilter): MyTask[] =>
  tasks.filter((task) => (project === null || task.projectKey === project) && (done || task.status !== 'done'))

export const STATUS_CHOICES: Choice<StoryStatus>[] = [
  { value: null, label: 'Any status' },
  ...STORY_STATUSES.map((value) => ({ value, label: words(value) })),
]
export const PRIORITY_CHOICES: Choice<StoryPriority>[] = [
  { value: null, label: 'Any priority' },
  ...STORY_PRIORITIES.map((value) => ({ value, label: value })),
]
