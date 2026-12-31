import {
  STORY_ACTIVITY_KINDS,
  type Actor,
  type Member,
  type Story,
  type StoryActivity as Entry,
  type StoryActivityKind,
  type StoryActivityPage,
  type StoryExternalLink,
  type StoryTask,
  type User,
} from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { mergePages } from './StoryActivity.tsx'
import { StoryView } from './StoryView.tsx'
import { actionsFor, describeActivity } from './story.ts'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {} }) }))

const user = (id: string, displayName: string) => ({ id, displayName, email: `${id}@example.com` }) as User
const ada = user('me', 'Ada')
const bob = user('bob', 'Bob')
const actor = (projectRole: Actor['projectRole']): Actor => ({ userId: 'me', orgRole: 'member', projectRole })
const labels = (role: Actor['projectRole'], status: Story['status'], assignee: User | null) =>
  actionsFor(actor(role), { status, assignee, version: 2 }).map(({ label }) => label)

it.each<[Actor['projectRole'], Story['status'], User | null, string[]]>([
  ['lead', 'draft', null, ['Mark ready']],
  ['lead', 'ready', null, ['Back to draft', 'Pick up']],
  ['lead', 'ready', bob, ['Back to draft', 'Start']],
  ['lead', 'in_progress', bob, ['Stop work', 'Send for review']],
  ['lead', 'in_review', bob, ['Back to in progress', 'Mark done']],
  ['lead', 'done', bob, ['Reopen']],
  ['developer', 'draft', null, []],
  ['developer', 'ready', null, ['Pick up']],
  ['developer', 'in_progress', ada, ['Stop work', 'Send for review']],
  ['developer', 'in_progress', bob, []],
  ['developer', 'in_review', ada, ['Back to in progress']],
  ['viewer', 'ready', null, []],
])('offers a %s the moves of a %s story: %#', (role, status, assignee, expected) => {
  expect(labels(role, status, assignee)).toEqual(expected)
})

it('sends the version with a transition, and nothing with a pick-up', () => {
  const [back, pickUp] = actionsFor(actor('lead'), { status: 'ready', assignee: null, version: 2 })
  expect(back).toMatchObject({ path: '/transition', body: { version: 2, to: 'draft' }, forward: false })
  expect(pickUp).toEqual({ label: 'Pick up', path: '/pickup', forward: true })
})

const nameOf = (id: string) => (id === 'bob' ? 'Bob' : 'a removed user')
const SENTENCES: Record<StoryActivityKind, [Record<string, unknown>, string]> = {
  created: [{}, 'created the story'],
  updated: [{ fields: ['title', 'dueDate'] }, 'changed the title, due date'],
  status_changed: [{ from: 'ready', to: 'in_progress' }, 'moved it from ready to in progress'],
  assigned: [{ assigneeId: 'bob' }, 'assigned it to Bob'],
  unassigned: [{ assigneeId: 'gone' }, 'unassigned a removed user'],
  blocked: [{ reason: 'Keys' }, 'blocked it: Keys'],
  unblocked: [{}, 'unblocked it'],
  task_added: [{ number: 1, title: 'Test' }, 'added task 1: Test'],
  task_updated: [{ number: 1, fields: ['status'], from: 'todo', to: 'done' }, 'moved task 1 from todo to done'],
  task_removed: [{ number: 1, title: 'Test' }, 'deleted task 1: Test'],
  link_added: [{ issueId: 'octo/hello#4' }, 'linked octo/hello#4'],
  link_removed: [{ issueId: 'octo/hello#4' }, 'unlinked octo/hello#4'],
  run_started: [{}, 'started a run'],
  run_finished: [{ status: 'completed' }, 'finished a run: completed'],
}

it.each(STORY_ACTIVITY_KINDS)('describes %s', (kind) => {
  const [data, sentence] = SENTENCES[kind]
  expect(describeActivity({ kind, data }, nameOf)).toBe(sentence)
  // The data is free form, so a sentence never depends on it.
  expect(describeActivity({ kind, data: {} }, nameOf)).not.toContain('undefined')
})

const entry = (id: number, values: Partial<Entry> = {}) =>
  ({ id, kind: 'created', actorId: 'me', data: {}, createdAt: '2026-12-22T09:05:30.000Z', ...values }) as Entry
const page = (ids: number[], nextCursor: number | null): StoryActivityPage => ({
  entries: ids.map((id) => entry(id)),
  actors: [{ id: 'me', displayName: 'Ada' }],
  nextCursor,
})

it('keeps older activity when a live refresh brings a new first page', () => {
  const loaded = mergePages(page([5, 4], 4), page([3, 2], 2))
  expect(loaded).toMatchObject({ nextCursor: 2 })
  const shown = mergePages(page([7, 6], 6), loaded)
  expect(shown.entries.map(({ id }) => id)).toEqual([7, 6, 5, 4, 3, 2])
  expect(shown.nextCursor).toBe(2)
  expect(mergePages(page([5, 4], 4), null).nextCursor).toBe(4)
})

const story = (values: Partial<Story> = {}) =>
  ({
    key: 'DEMO-4',
    number: 4,
    title: 'Login',
    description: '',
    status: 'in_progress',
    priority: 'high',
    assignee: null,
    labels: [],
    acceptanceCriteria: [],
    isBlocked: false,
    blockedReason: null,
    dueDate: null,
    version: 1,
    createdBy: null,
    createdAt: '2026-12-22T09:05:30.000Z',
    ...values,
  }) as Story

const view = (role: Actor['projectRole'], props: Partial<Parameters<typeof StoryView>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(StoryView, {
      projectKey: 'DEMO',
      actor: actor(role),
      story: story(),
      links: [],
      tasks: [],
      members: [{ user: bob, role: 'developer' } as Member],
      activity: { entries: [], actors: [], nextCursor: null },
      ...props,
    }),
  )

it('says so when a part of the story is empty', () => {
  const html = view('viewer')
  for (const text of [
    'No description yet.',
    'No acceptance criteria yet.',
    'No tasks yet.',
    'No activity yet.',
    'Unassigned',
    'a removed user',
  ]) {
    expect(html).toContain(text)
  }
  expect(html).not.toContain('Linked issues')
})

const full = {
  story: story({
    description: 'With Google',
    assignee: ada,
    isBlocked: true,
    blockedReason: 'Keys',
    labels: ['api'],
    dueDate: '2026-12-31',
    acceptanceCriteria: [
      { id: 'a', text: 'Works', met: true },
      { id: 'b', text: 'Is fast', met: false },
    ],
  }),
  tasks: [{ id: 't', number: 1, title: 'Test it', description: '', status: 'done', assignee: bob } as StoryTask],
  links: [
    { provider: 'github', issueId: 'octo/hello#4', url: 'https://github.com/octo/hello/issues/4', title: null },
  ] as StoryExternalLink[],
  activity: page([2, 1], 1),
}

it('shows every part of a story', () => {
  const html = view('viewer', full)
  for (const text of [
    'DEMO-4',
    'Login</h2>',
    'With Google',
    'Blocked: Keys',
    '1 of 2 met',
    'Is fast',
    '1 of 1 done',
    'Test it',
    'Bob',
    '2026-12-31',
    '>api<',
    'octo/hello#4',
    'created the story',
    '2026-12-22 09:05 UTC',
    'Load more',
  ]) {
    expect(html).toContain(text)
  }
})

it('offers changes only to those who may make them', () => {
  const editing = ['>Edit<', 'aria-label="New task"', 'aria-label="Actions for Test it"', '>Send for review<']
  const viewer = view('viewer', full)
  for (const control of editing) expect(viewer).not.toContain(control)
  // Both criteria are there, but cannot be ticked.
  expect(viewer.match(/role="checkbox"[^>]*aria-disabled="true"/g)).toHaveLength(2)
  const mine = view('developer', full)
  for (const control of editing) expect(mine).toContain(control)
  expect(mine).not.toContain('id="story-assignee"')
  expect(view('developer', { ...full, story: { ...full.story, assignee: bob } })).not.toContain('>Edit<')
  expect(view('lead', full)).toContain('id="story-assignee"')
})
