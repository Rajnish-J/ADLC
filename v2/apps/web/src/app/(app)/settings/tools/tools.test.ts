import type { ToolSet, ToolSetting } from '@adlc/contracts'
import { expect, it } from 'vitest'
import { countText, found, whoText } from './tools.ts'

const tool = (name: string, more: Partial<ToolSetting> = {}): ToolSetting => ({
  ...{ name, label: name, description: '', access: 'read', enabled: true, isNew: false, assistants: [], ...more },
})
const builtin: ToolSet = {
  ...{ id: 'builtin', kind: 'builtin', name: 'Built in', enabled: true, problem: null },
  tools: [tool('list_stories', { description: 'Lists the stories.' }), tool('add_task', { enabled: false })],
}
const docs: ToolSet = {
  ...{ id: 'x', kind: 'mcp', name: 'Docs', enabled: true, problem: null },
  tools: [tool('mcp__docs__find', { isNew: true })],
}
const empty: ToolSet = { ...docs, id: 'y', name: 'Empty', tools: [] }

it('finds tools by all words, in their text or the name of their group', () => {
  const names = (search: string) =>
    found([builtin, docs, empty], search).flatMap((group) => group.tools.map(({ name }) => name))
  expect(found([builtin, docs, empty], ' ')).toHaveLength(3)
  expect(names('STORIES lists')).toEqual(['list_stories'])
  expect(names('docs')).toEqual(['mcp__docs__find'])
  expect(found([builtin, docs, empty], 'nothing like it')).toEqual([])
})

it('counts what is on and what is new', () => {
  expect(countText(builtin)).toBe('1 of 2 on')
  expect(countText(docs)).toBe('1 of 1 on, 1 new')
  expect(countText({ ...builtin, enabled: false })).toBe('0 of 2 on')
})

it('says who has a tool', () => {
  expect(whoText({ assistants: [] }, 2)).toBe('Only in chats that it is attached to')
  expect(whoText({ assistants: ['A'] }, 2)).toBe('A')
  expect(whoText({ assistants: ['A', 'B'] }, 2)).toBe('All assistants')
})
