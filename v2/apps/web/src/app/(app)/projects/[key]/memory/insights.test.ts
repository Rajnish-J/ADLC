import type { MemoryInsight, MemoryInsights, MemoryPreview } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { insightsOf, insightsQuery, originLink, roomText, useText } from './insights.ts'
import { InsightsView } from './InsightsView.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ push: () => {} }) }))

const CHAT = '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33'

it('reads the address, and ignores what the API would refuse', () => {
  const usual = { show: 'all', page: 1, chat: null, assistant: null } as const
  expect(insightsOf({ show: 'x', page: '0', chat: 'mine', assistant: 'nobody' })).toEqual(usual)
  const filter = { show: 'old', page: 2, chat: CHAT, assistant: 'stories' } as const
  expect(insightsOf({ show: 'old', page: '2', chat: CHAT, assistant: 'stories' })).toEqual(filter)
  expect(insightsQuery(filter)).toEqual({ view: 'insights', ...filter })
  expect(insightsQuery(usual)).toEqual({ view: 'insights', show: null, page: null, chat: null, assistant: null })
})

it('links a source, and only names one that is gone', () => {
  const link = (type: 'run' | 'story' | 'chat' | 'debug' | 'person', name: string | null, ref: string | null) =>
    originLink('DEMO', { type, name, ref })
  expect(link('run', 'Quick fix', 'r')).toEqual({ text: 'a run of Quick fix', href: '/projects/DEMO/workflow/runs/r' })
  expect(link('story', 'DEMO-2 Pay', '2')).toEqual({ text: 'DEMO-2 Pay', href: '/projects/DEMO/stories/2' })
  expect(link('chat', 'Payments', 'c').href).toBe('/chat/c')
  expect(link('debug', 'a solved failure', 'd').href).toBe('/projects/DEMO/debug/d')
  expect(link('person', 'Asha', null)).toEqual({ text: 'Asha', href: null })
  expect(link('run', null, null)).toEqual({ text: 'a deleted run', href: null })
})

it('says how an item is used', () => {
  expect(useText({ use: 'always', runs: 2 })).toBe('given to every chat it is for, and given to 2 runs')
  expect(useText({ use: 'runs', runs: 1 })).toBe('given to 1 run')
  expect(useText({ use: 'no_room', runs: 0 })).toBe('no room for it in a chat')
  expect(roomText({ used: 1200, max: 8000 })).toBe('1,200 of 8,000 characters')
})

const item: MemoryInsight = {
  ...{ id: 'i', level: 'project', text: 'Use <b>UTC</b>', kind: 'convention', status: 'accepted', source: 'run' },
  ...{ pinned: true, use: 'always', runs: 0, isOld: true, updatedAt: '2026-01-31T10:20:30.000Z' },
  origins: [
    { type: 'run', name: null, ref: null },
    { type: 'story', name: 'DEMO-2 Pay', ref: '2' },
  ],
}
const none: MemoryInsights = {
  counts: { level: [], kind: [], status: [], source: [] },
  shown: { all: 0, unused: 0, old: 0 },
  items: [],
  chats: [],
}
const some: MemoryInsights = {
  counts: { ...none.counts, level: [{ value: 'personal', count: 3 }], source: [{ value: 'chat', count: 1_234 }] },
  shown: { all: 120, unused: 0, old: 1 },
  items: [item],
  chats: [{ id: CHAT, title: 'Payments', assistant: 'stories' }],
}
const preview: MemoryPreview = {
  text: '## Memory\n\n- Use UTC',
  levels: [{ level: 'note', used: 10, max: 4_000 }],
  leftOut: [{ level: 'personal', id: 'x', text: 'Did not fit' }],
}
const html = (insights: MemoryInsights, more: MemoryPreview, chat: string | null = null) =>
  renderToStaticMarkup(
    createElement(InsightsView, {
      ...{ projectKey: 'DEMO', insights, preview: more },
      assistants: [
        { name: 'default', label: 'General', description: '', draft: null, tools: [] },
        {
          ...{ name: 'stories', label: 'Stories', description: '', draft: null },
          tools: [{ name: 'search_memory', label: '', access: 'read', available: true, reason: null }],
        },
      ],
      filter: { show: 'all', page: 2, chat, assistant: null },
    }),
  )

it('shows the numbers, the items with their sources, the pages and the preview', () => {
  const page = html(some, preview, CHAT)
  for (const text of [
    'You, all chats',
    '1,234',
    'Use &lt;b&gt;UTC',
    'a deleted run',
    'href="/projects/DEMO/stories/2"',
    'Page 2 of 3',
    '- Use UTC',
    'Did not fit',
    'Stories can also search',
  ]) {
    expect(page).toContain(text)
  }
  // Without a chat it is the general assistant, which has no such tool here.
  expect(html(some, preview)).toContain('General cannot search')
})

it('has something to say when nothing is remembered', () => {
  const page = html(none, { text: '', levels: [], leftOut: [] })
  expect(page).toContain('Nothing is remembered yet')
  expect(page).toContain('Nothing was left out')
  expect(page).not.toContain('What there is')
})
