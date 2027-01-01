import type { GivenLevel } from '@adlc/contracts'
import { expect, it } from 'vitest'
import { chooseMemory, fitMemory, GIVEN_CHARS, memoryText, type GivenItem } from './given.js'

const item = (id: string, chars: number, level: GivenLevel = 'personal'): GivenItem => ({
  level,
  id,
  text: 'x'.repeat(chars),
  pinned: false,
})
const ids = (items: readonly { id: string }[]) => items.map(({ id }) => id)

it('takes the first items that fit, and never a later one in the place of an earlier one', () => {
  const room = { project: 10, personal: 10, conversation: 10, note: 10 }
  const { given, leftOut } = fitMemory(
    [item('a', 6), item('b', 5), item('c', 1), item('d', 10, 'project'), item('e', 11, 'conversation')],
    room,
  )
  expect(ids(given)).toEqual(['a', 'd'])
  expect(ids(leftOut)).toEqual(['b', 'c', 'e'])
})

const own = (
  id: string,
  pinned: boolean,
  text = 'x'.repeat(1_000),
  level: 'personal' | 'conversation' = 'personal',
) => ({
  id,
  level,
  text,
  pinned,
})

it('prefers pinned and then newer items, and gives each level its own room', () => {
  // As listPersonalMemory gives them: pinned first, then the newest.
  const many = Array.from({ length: 10 }, (_, i) => own(`new${i}`, false))
  const { given, leftOut } = chooseMemory({
    project: [{ id: 'p', title: 'Rule', content: 'Use\n\ntabs', pinned: true }],
    own: [own('pinned', true), ...many, own('chat', false, 'We chose B', 'conversation')],
    ratings: [
      { messageId: 'r1', rating: 'down', note: 'older' },
      { messageId: 'r2', rating: 'up', note: null },
      { messageId: 'r3', rating: 'down', note: 'newer' },
    ],
  })
  expect(ids(given)).toEqual(['p', 'pinned', 'new0', 'new1', 'new2', 'new3', 'new4', 'chat', 'r3', 'r1'])
  expect(ids(leftOut)).toEqual(['new5', 'new6', 'new7', 'new8', 'new9'])
  expect(given[0]!.text).toBe('Rule: Use tabs')
  const sizes = given.filter(({ level }) => level === 'personal').reduce((sum, { text }) => sum + text.length, 0)
  expect(sizes).toBeLessThanOrEqual(GIVEN_CHARS.personal)
})

it('cuts a long text of the project, and says how to get the rest', () => {
  const { given } = chooseMemory({
    project: [{ id: 'p', title: 'Long', content: 'y'.repeat(20_000), pinned: true }],
    own: [],
    ratings: [],
  })
  expect(given[0]!.text.length).toBeLessThan(2_100)
  expect(given[0]!.text).toMatch(/use search_memory\]$/)
})

it('is written as one section, and as nothing when there is nothing', () => {
  const names = { project: 'DEMO', person: 'Asha' }
  expect(memoryText({ given: [] }, names)).toBe('')
  const text = memoryText({ given: [item('a', 3, 'project'), item('b', 2), item('c', 1, 'note')] }, names)
  expect(text).toContain('### Pinned by the team of DEMO\n\n- xxx')
  expect(text).toContain('### About Asha, for all their chats\n\n- xx')
  expect(text).not.toContain('### For this chat')
  expect(text).toContain('wants to be better')
})
