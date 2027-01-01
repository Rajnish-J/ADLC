import type { Actor, MemoryItem, PersonalMemory } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  apiPath,
  controlsOf,
  filterOf,
  isFiltered,
  MAX_SHOWN,
  NO_FILTER,
  toCreateInput,
  toUpdateInput,
  valuesOf,
  viewOf,
  writableScopes,
  writableStories,
  type StoryRef,
} from './memory.ts'
import { NewMemoryDialog } from './MemoryFormDialog.tsx'
import { MemoryRows } from './MemoryRows.tsx'
import { MyMemory } from './MyMemory.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }))

const ME = '5b0f6f0e-3c7a-4d0e-9f5e-0d6f3f1f7a11'
const OWN = '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33'
const OTHER = '1e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d34'
const actor = (projectRole: Actor['projectRole'], orgRole: Actor['orgRole'] = 'member'): Actor => ({
  userId: ME,
  orgRole,
  projectRole,
})
const CURATORS = [actor(null, 'org_admin'), actor('owner'), actor('lead')]

const own: StoryRef = {
  id: OWN,
  number: 4,
  key: 'DEMO-4',
  title: 'Pay',
  assignee: { id: ME, displayName: 'Me', email: 'me@example.com', avatarUrl: null, orgRole: 'member' },
}
const other: StoryRef = { ...own, id: OTHER, number: 5, key: 'DEMO-5', assignee: null }
const STORIES = [own, other]

const item: MemoryItem = {
  id: 'm',
  projectId: 'p',
  scope: 'project',
  storyId: null,
  kind: 'decision',
  status: 'accepted',
  title: 'Use UTC',
  content: 'Never <i>local</i> time.',
  tags: ['time'],
  pinned: true,
  fileRefs: [{ path: 'src/time.ts', startLine: 3, endLine: 9 }],
  source: 'manual',
  sourceRef: null,
  promotedFromId: null,
  runId: null,
  createdById: ME,
  decidedById: 'gone',
  decidedAt: '2026-12-23T09:05:30.000Z',
  decisionComment: 'Agreed.',
  embeddingModel: null,
  embeddedAt: null,
  createdAt: '2026-12-22T09:05:30.000Z',
  updatedAt: '2026-12-22T09:05:30.000Z',
}
const storyItem: MemoryItem = { ...item, scope: 'story', storyId: OWN, pinned: false }

const rows = (who: Actor, items: MemoryItem[], more: object = {}) =>
  renderToStaticMarkup(
    createElement(MemoryRows, {
      projectKey: 'DEMO',
      actor: who,
      items,
      stories: STORIES,
      people: { [ME]: 'Ada' },
      ...more,
    }),
  )
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(([, text]) => text)

describe('list', () => {
  it('shows an item with all that is known about it, as plain text', () => {
    const html = rows(actor('viewer'), [item])
    for (const text of [
      'Use UTC',
      'decision, project, updated 2026-12-22',
      '>accepted<',
      '>pinned<',
      'Never &lt;i&gt;local&lt;/i&gt; time.',
      'time',
      'src/time.ts:3-9',
      'written by hand, by Ada',
      'Decided 2026-12-23 by a removed user: Agreed.',
    ]) {
      expect(html).toContain(text)
    }
  })

  it('links the story of a story item', () => {
    const html = rows(actor('viewer'), [storyItem])
    expect(html).toContain('decision, story DEMO-4')
    expect(html).toContain('href="/projects/DEMO/stories/4"')
  })

  it('says so when it is empty, when nothing matches, how it searched and when there may be more', () => {
    expect(rows(actor('lead'), [])).toContain('No memories yet')
    expect(rows(actor('lead'), [], { filtered: true })).toContain('No memory matches')
    expect(rows(actor('lead'), [item], { mode: 'keyword' })).toContain('1 result, best first, found by words.')
    const many = Array.from({ length: MAX_SHOWN }, (_, n) => ({ ...item, id: `m${n}` }))
    expect(rows(actor('lead'), many)).toContain('Only the first 50 are shown.')
    expect(rows(actor('lead'), many.slice(1))).not.toContain('Only the first')
  })
})

describe('permissions', () => {
  it('lets those who curate do everything that fits the item', () => {
    for (const who of CURATORS) {
      expect(buttons(rows(who, [item]))).toEqual(['Edit', 'Unpin', 'Archive'])
      expect(buttons(rows(who, [{ ...item, pinned: false, status: 'proposed' }]))).toEqual([
        'Accept',
        'Reject',
        'Edit',
        'Pin',
        'Archive',
      ])
      expect(buttons(rows(who, [storyItem]))).toEqual(['Edit', 'Archive'])
      expect(buttons(rows(who, [{ ...item, status: 'archived' }]))).toEqual([])
    }
  })

  it('lets a developer change items of their own stories, but not decide', () => {
    const developer = actor('developer')
    expect(buttons(rows(developer, [{ ...storyItem, status: 'proposed' }]))).toEqual(['Edit', 'Archive'])
    for (const one of [item, { ...storyItem, storyId: OTHER }, { ...storyItem, storyId: null }]) {
      expect(buttons(rows(developer, [one]))).toEqual([])
    }
    expect(controlsOf(actor('viewer'), storyItem, own)).toEqual({
      edit: false,
      pin: false,
      decide: false,
      archive: false,
    })
  })

  it('offers a new item only where the person may write', () => {
    expect(writableScopes(actor('lead'), STORIES)).toEqual(['project', 'story'])
    expect(writableScopes(actor('lead'), [])).toEqual(['project'])
    expect(writableScopes(actor('developer'), STORIES)).toEqual(['story'])
    expect(writableStories(actor('developer'), STORIES)).toEqual([own])
    const dialog = (who: Actor, stories: StoryRef[]) =>
      renderToStaticMarkup(createElement(NewMemoryDialog, { projectKey: 'DEMO', actor: who, stories }))
    expect(dialog(actor('developer'), STORIES)).toContain('New memory')
    expect(dialog(actor('developer'), [other])).toBe('')
    expect(dialog(actor('viewer'), STORIES)).toBe('')
  })
})

describe('filters', () => {
  it('reads the address, and ignores what the API would refuse', () => {
    const filter = filterOf({ q: ' money ', scope: 'story', kind: 'note', status: 'archived' })
    expect(filter).toEqual({ q: 'money', scope: 'story', kind: 'note', status: 'archived' })
    expect(filterOf({ q: ' ', scope: 'x', kind: ['note', 'note'], status: 'gone' })).toEqual(NO_FILTER)
    expect([isFiltered(filter), isFiltered(NO_FILTER)]).toEqual([true, false])
  })

  it('lists, or searches when there is a text', () => {
    expect(apiPath('DEMO', NO_FILTER)).toBe('/projects/DEMO/memory')
    expect(apiPath('DEMO', { ...NO_FILTER, status: 'proposed' })).toBe('/projects/DEMO/memory?status=proposed')
    expect(apiPath('DEMO', { ...NO_FILTER, q: 'a&b', kind: 'note' })).toBe(
      '/projects/DEMO/memory/search?q=a%26b&kind=note&limit=50',
    )
  })
})

describe('form', () => {
  const values = { ...valuesOf(null), title: ' Money ', tags: 'Billing, api' }

  it('makes a project or a story item', () => {
    const common = { kind: 'note', title: 'Money', content: '', tags: ['billing', 'api'], fileRefs: [] }
    expect(toCreateInput({ ...values, pinned: true, storyId: OWN }).input).toEqual({
      ...common,
      scope: 'project',
      pinned: true,
    })
    // Pinned before the scope changed.
    expect(toCreateInput({ ...values, scope: 'story', pinned: true, storyId: OWN }).input).toEqual({
      ...common,
      scope: 'story',
      storyId: OWN,
      pinned: false,
    })
  })

  it('says what is missing', () => {
    expect(Object.keys(toCreateInput({ ...valuesOf(null), scope: 'story' }).errors!).sort()).toEqual([
      'storyId',
      'title',
    ])
    expect(toCreateInput({ ...values, tags: 'x'.repeat(41) }).errors).toHaveProperty('tags')
  })

  it('sends only what an edit changed', () => {
    expect(toUpdateInput(valuesOf(item), item).input).toEqual({})
    expect(toUpdateInput({ ...valuesOf(item), title: 'Use UTC only', pinned: false }, item).input).toEqual({
      title: 'Use UTC only',
      pinned: false,
    })
    // Its story was deleted.
    const orphan = { ...storyItem, storyId: null }
    expect(toUpdateInput({ ...valuesOf(orphan), kind: 'note' }, orphan).input).toEqual({ kind: 'note' })
  })
})

it('has a view for what is remembered about the person, with everything they can do', () => {
  expect([{}, { view: 'mine' }, { view: 'other' }, { view: ['mine'] }].map(viewOf)).toEqual([null, 'mine', null, null])
  const memory: PersonalMemory = {
    id: 'm',
    level: 'personal',
    text: 'Likes <b>short</b> answers',
    pinned: true,
    source: 'chat',
    chat: { id: 'c', title: 'Payments' },
    createdAt: '2026-12-31T10:20:30.000Z',
    updatedAt: '2026-12-31T10:20:30.000Z',
  }
  const html = (items: PersonalMemory[]) => renderToStaticMarkup(createElement(MyMemory, { items }))
  const shown = html([memory, { ...memory, id: 'n', level: 'conversation', pinned: false, chat: null }])
  for (const text of [
    '&lt;b&gt;short',
    '/chat/c',
    'Payments',
    'a deleted chat',
    'one chat',
    'Unpin',
    'Edit',
    'Delete',
  ]) {
    expect(shown).toContain(text)
  }
  expect(html([])).toContain('Nothing is remembered about you')
})
