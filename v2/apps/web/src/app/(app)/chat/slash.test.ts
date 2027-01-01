import type { ChatOption } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Attachments } from './[id]/Attachments.tsx'
import { attach, detach, matching, tokenAt, withoutToken, withSlash } from './slash.ts'

it.each([
  ['/', 1, ''],
  ['/pla', 4, 'pla'],
  ['ask /pla', 8, 'pla'],
  ['ask\n/pla', 8, 'pla'],
  // The cursor is in the middle.
  ['/planner', 4, 'pla'],
  // A path, an address, and a word that is finished.
  ['src/lib', 7, null],
  ['https://example.com', 19, null],
  ['/usr/bin', 8, null],
  ['/pla now', 8, null],
  ['', 0, null],
  ['/pla', 0, null],
])('finds what is typed after the slash in %j at %i', (text, cursor, query) => {
  expect(tokenAt(text, cursor)?.query ?? null).toBe(query)
})

it('takes the token out of the text, and puts a slash in where it opens the menu', () => {
  const text = 'ask /pla now'
  expect(withoutToken(text, tokenAt(text, 8)!)).toBe('ask  now')
  expect(withSlash('', 0)).toEqual({ text: '/', cursor: 1 })
  expect(withSlash('ask', 3)).toEqual({ text: 'ask /', cursor: 5 })
  for (const at of [0, 2, 3]) {
    const next = withSlash('a b', at)
    expect(tokenAt(next.text, next.cursor)?.query).toBe('')
  }
})

const option = (kind: ChatOption['kind'], name: string, hint = ''): ChatOption => ({
  ...{ kind, id: name, name, hint, description: '' },
})

it('shows what matches by kind, a start before a middle, and how many more there are', () => {
  const options = [
    option('tool', 'Plan a run'),
    option('agent', 'The planner'),
    option('agent', 'Planner'),
    option('agent', 'Code', 'plan-code'),
    option('skill', 'Review'),
  ]
  const names = matching(options, 'PLAN').map((group) => [group.kind, ...group.options.map(({ name }) => name)])
  expect(names).toEqual([
    ['agent', 'Planner', 'Code', 'The planner'],
    ['tool', 'Plan a run'],
  ])
  expect(matching(options, 'zzz')).toEqual([])
  expect(matching(options, '', 2)[0]).toMatchObject({ kind: 'agent', options: [{}, {}], more: 1 })
})

it('attaches once, and one agent at a time', () => {
  const [a, b, skill] = [option('agent', 'a'), option('agent', 'b'), option('skill', 's')]
  const list = attach(attach(attach([], a), skill), skill)
  expect(list).toEqual([
    { kind: 'agent', id: 'a' },
    { kind: 'skill', id: 's' },
  ])
  expect(attach(list, b).map(({ id }) => id)).toEqual(['s', 'b'])
  expect(detach(list, a).map(({ id }) => id)).toEqual(['s'])
})

it('shows what is attached, why something is left out, and how to remove it', () => {
  const attachments = [
    { kind: 'agent' as const, id: 'a', name: 'Planner' },
    { kind: 'mcp' as const, id: 'm', name: 'Notes' },
  ]
  const html = renderToStaticMarkup(
    createElement(Attachments, {
      attachments,
      leftOut: [{ kind: 'mcp', id: 'm', problem: 'It was removed.' }],
      ...{ busy: false, onRemove: () => {} },
    }),
  )
  expect(html).toContain('aria-label="Remove Planner"')
  expect(html).toContain('MCP server: ')
  expect(html.match(/Left out\./g)).toHaveLength(1)
  expect(html).toContain('Left out. It was removed.')
})
