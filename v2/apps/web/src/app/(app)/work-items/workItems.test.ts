import type { MyTask, Story } from '@adlc/contracts'
import { expect, it } from 'vitest'
import {
  filterOf,
  isFiltered,
  NO_FILTER,
  projectKeyOf,
  projectsOf,
  storyGroups,
  tasksToShow,
  workItemsHref,
  type WorkFilter,
} from './workItems.ts'

const story = (key: string, status: Story['status'], priority: Story['priority'] = 'medium') =>
  ({ key, number: Number(key.split('-').at(-1)), status, priority }) as Story
const task = (projectKey: string, status: MyTask['status']) => ({ projectKey, status }) as MyTask

const STORIES = [story('OPS-1', 'done'), story('DEMO-2', 'ready', 'high'), story('DEMO-3', 'draft')]
const TASKS = [task('DEMO', 'todo'), task('OPS', 'done'), task('WEB', 'in_progress')]

it('reads the filters from the address and writes them back', () => {
  const filter: WorkFilter = { project: 'DEMO', status: 'ready', priority: 'high', done: true }
  const params = Object.fromEntries(new URL(workItemsHref(filter), 'http://localhost').searchParams)
  expect(filterOf(params, ['DEMO'])).toEqual(filter)
  expect(workItemsHref(NO_FILTER)).toBe('/work-items')
  expect(filterOf({ project: 'GONE', status: 'x', priority: ['high'], done: '1' }, ['DEMO'])).toEqual(NO_FILTER)
  // Showing finished work narrows nothing.
  expect([isFiltered(filter), isFiltered({ ...NO_FILTER, done: true })]).toEqual([true, false])
})

it('names the projects with work in them once', () => {
  expect(projectKeyOf(story('DEMO-12', 'draft'))).toBe('DEMO')
  expect(projectsOf(STORIES, TASKS)).toEqual(['DEMO', 'OPS', 'WEB'])
})

const groups = (filter: Partial<WorkFilter>) =>
  storyGroups(STORIES, { ...NO_FILTER, ...filter }).map(({ status, stories }) => [status, ...stories.map((s) => s.key)])

it('groups stories by status, in the order of the work, without finished ones', () => {
  expect(groups({})).toEqual([
    ['draft', 'DEMO-3'],
    ['ready', 'DEMO-2'],
  ])
  expect(groups({ done: true }).at(-1)).toEqual(['done', 'OPS-1'])
  expect(groups({ status: 'done' })).toEqual([['done', 'OPS-1']])
  expect(groups({ project: 'DEMO', priority: 'high' })).toEqual([['ready', 'DEMO-2']])
})

it('filters tasks by project and by whether they are done', () => {
  const keys = (filter: Partial<WorkFilter>) =>
    tasksToShow(TASKS, { ...NO_FILTER, ...filter }).map(({ projectKey }) => projectKey)
  expect(keys({})).toEqual(['DEMO', 'WEB'])
  expect(keys({ done: true })).toEqual(['DEMO', 'OPS', 'WEB'])
  expect(keys({ project: 'OPS', done: true })).toEqual(['OPS'])
})
