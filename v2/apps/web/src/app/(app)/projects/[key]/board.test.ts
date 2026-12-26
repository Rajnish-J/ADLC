import {
  DEFAULT_BOARD_COLUMNS,
  STORY_STATUSES,
  type Actor,
  type BoardDetails,
  type Me,
  type Story,
  type StoryStatus,
  type User,
} from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { SessionProvider } from '../../../../components/SessionProvider.tsx'
import { applyMove, canDrop, toMove } from './board.ts'
import { StoryBoard } from './StoryBoard.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {} }) }))

const person = (id: string) => ({ id, displayName: `Person ${id}`, orgRole: 'member' }) as User
const me = person('me')
const actor = (projectRole: Actor['projectRole']): Actor => ({ userId: 'me', orgRole: 'member', projectRole })
const story = (id: string, status: StoryStatus, values: Partial<Story> = {}) =>
  ({
    id,
    key: `DEMO-${id}`,
    number: Number(id),
    title: `Story ${id}`,
    status,
    priority: 'low',
    assignee: null,
    labels: [],
    acceptanceCriteria: [],
    isBlocked: false,
    dueDate: null,
    ...values,
  }) as Story

const mine = { assignee: me }
const theirs = { assignee: person('other') }
/** The other columns the card may go to. */
const targets = (who: Actor, card: Story) =>
  STORY_STATUSES.filter((status) => status !== card.status && canDrop(who, card, status))

it.each<[Actor['projectRole'], StoryStatus, Partial<Story>, StoryStatus[]]>([
  ['lead', 'draft', {}, ['ready']],
  ['lead', 'ready', {}, ['draft', 'in_progress']],
  ['lead', 'in_review', theirs, ['in_progress', 'done']],
  ['lead', 'done', theirs, ['in_progress']],
  ['developer', 'draft', mine, []],
  // Nobody has it, so a developer may pick it up.
  ['developer', 'ready', {}, ['in_progress']],
  ['developer', 'ready', theirs, []],
  ['developer', 'in_progress', mine, ['ready', 'in_review']],
  ['developer', 'in_progress', theirs, []],
  ['developer', 'in_review', mine, ['in_progress']],
  ['viewer', 'ready', {}, []],
  ['viewer', 'in_progress', mine, []],
])('a %s may move a %s story %o to %o', (role, status, values, expected) => {
  expect(targets(actor(role), story('1', status, values))).toEqual(expected)
})

it('lets only those who may edit a story change its place', () => {
  expect(canDrop(actor('lead'), story('1', 'draft'), 'draft')).toBe(true)
  expect(canDrop(actor('developer'), story('1', 'in_progress', mine), 'in_progress')).toBe(true)
  expect(canDrop(actor('developer'), story('1', 'ready'), 'ready')).toBe(false)
})

const board = [story('1', 'ready'), story('2', 'ready'), story('3', 'draft'), story('4', 'ready')]
const [one, two, three] = board as [Story, Story, Story, Story]

it('says between which cards a story was dropped', () => {
  const drop = (overId: string | null, after: boolean) => toMove(board, three, { to: 'ready', overId, after })
  expect(drop('1', false)).toEqual({ to: 'ready', beforeId: '1' })
  expect(drop('1', true)).toEqual({ to: 'ready', afterId: '1', beforeId: '2' })
  expect(drop('4', true)).toEqual({ to: 'ready', afterId: '4' })
  expect(drop(null, false)).toEqual({ to: 'ready', afterId: '4' })
  expect(toMove(board, one, { to: 'done', overId: null, after: false })).toEqual({ to: 'done' })
})

it('asks for nothing when the card stays where it is', () => {
  for (const [overId, after] of [
    ['2', false],
    ['1', true],
    ['4', false],
  ] as const) {
    expect(toMove(board, two, { to: 'ready', overId, after })).toBeNull()
  }
  expect(toMove(board, two, { to: 'ready', overId: '4', after: true })).toEqual({ to: 'ready', afterId: '4' })
})

const order = (stories: Story[], status: StoryStatus) => stories.filter((s) => s.status === status).map(({ id }) => id)

it('shows the move before the API answers', () => {
  const moved = applyMove(board, '3', { to: 'ready', afterId: '1', beforeId: '2' }, me)
  expect(order(moved, 'ready')).toEqual(['1', '3', '2', '4'])
  expect(order(moved, 'draft')).toEqual([])
  expect(order(applyMove(board, '4', { to: 'ready', beforeId: '1' }, me), 'ready')).toEqual(['4', '1', '2'])
  // The original is untouched, so a refused move can go back.
  expect(order(board, 'ready')).toEqual(['1', '2', '4'])
  // The card it was dropped after is gone, and so is the story itself.
  expect(order(applyMove(board, '3', { to: 'ready', afterId: 'x', beforeId: '2' }, me), 'ready')[1]).toBe('3')
  expect(applyMove(board, 'x', { to: 'ready' }, me)).toBe(board)
})

it('assigns a story that is picked up, and frees one that is put back', () => {
  const find = (stories: Story[]) => stories.find(({ id }) => id === '1')!
  expect(find(applyMove(board, '1', { to: 'in_progress' }, me)).assignee).toBe(me)
  const started = [story('1', 'in_progress', theirs)]
  expect(find(applyMove(started, '1', { to: 'ready' }, me)).assignee).toBeNull()
  expect(find(applyMove(started, '1', { to: 'in_review' }, me)).assignee).toBe(theirs.assignee)
})

const show = (stories: Story[], who: Actor) => {
  const details = { board: { columns: DEFAULT_BOARD_COLUMNS }, stories, links: [] } as unknown as BoardDetails
  const element = createElement(StoryBoard, { projectKey: 'DEMO', actor: who, details })
  return renderToStaticMarkup(createElement(SessionProvider, { me: { user: me } as Me, children: element }))
}

it('says so when there are no stories', () => {
  expect(show([], actor('viewer'))).toContain('No stories yet')
  expect(show([], actor('lead'))).toContain('Create the first one')
})

it('shows each story in its column, with its details', () => {
  const card = story('7', 'in_review', {
    title: 'Login',
    isBlocked: true,
    labels: ['api'],
    dueDate: '2026-12-31',
    acceptanceCriteria: [
      { id: 'a', text: 'A', met: true },
      { id: 'b', text: 'B', met: false },
    ],
  })
  const html = show([card], actor('viewer'))
  const column = html.slice(html.indexOf('aria-label="In review"'), html.indexOf('aria-label="Done"'))
  for (const text of ['DEMO-7', '>Login<', '>low<', '>unassigned<', '>blocked<', '>api<', '2026-12-31', ' 1/2 ']) {
    expect(column).toContain(text)
  }
  expect(column).toContain('href="/projects/DEMO/stories/7"')
  expect(html.match(/<li/g)).toHaveLength(1)
})

it('offers a handle and Add only to those who may use them', () => {
  const lead = show(board, actor('lead'))
  expect(lead.match(/aria-label="Move DEMO-/g)).toHaveLength(4)
  // New stories start as draft or ready.
  expect(lead.match(/aria-label="Add a story to /g)).toHaveLength(2)
  const developer = show(board, actor('developer'))
  expect(developer.match(/aria-label="Move DEMO-/g)).toHaveLength(3)
  expect(developer).not.toContain('Add a story')
  expect(show(board, actor('viewer'))).not.toContain('Move DEMO-')
})
