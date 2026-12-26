import type { StoryStatus } from '@adlc/contracts'
import { expect, it } from 'vitest'
import { nextPlace, type Target } from './boardKeys.ts'

const HEIGHT = 100
const column = (status: StoryStatus, left: number): Target => ({
  id: `column-${status}`,
  status,
  isCard: false,
  box: { left, top: 0, width: 280, height: 500 },
})
const card = (id: string, status: StoryStatus, left: number, top: number): Target => ({
  id,
  status,
  isCard: true,
  // A little inside its column, as on the page.
  box: { left: left + 15, top, width: 250, height: HEIGHT },
})
// Draft does not take the card, so it is not among the targets.
const targets = [
  column('done', 900),
  column('ready', 300),
  column('in_progress', 600),
  card('a', 'ready', 300, 40),
  card('b', 'ready', 300, 150),
  card('c', 'in_progress', 600, 40),
  card('d', 'in_progress', 600, 150),
]
const at = (id: string, offset = 0) => {
  const { box } = targets.find((target) => target.id === id)!
  return { ...box, top: box.top + offset }
}

it.each([
  ['ArrowRight', 'a', { x: 615, y: 38 }],
  // The nearest card, not the first.
  ['ArrowRight', 'b', { x: 615, y: 148 }],
  // An empty column.
  ['ArrowRight', 'd', { x: 900, y: 40 }],
  ['ArrowLeft', 'c', { x: 315, y: 38 }],
  ['ArrowLeft', 'a', undefined],
  ['ArrowDown', 'a', { x: 315, y: 148 }],
  ['ArrowUp', 'b', { x: 315, y: 38 }],
  ['ArrowUp', 'a', undefined],
  // Past the last card, once.
  ['ArrowDown', 'd', { x: 615, y: 152 }],
  ['Tab', 'a', undefined],
])('%s from %s goes to %o', (key, id, expected) => {
  expect(nextPlace(key, at(id), targets, id)).toEqual(expected)
})

it('stops at the end of a column', () => {
  expect(nextPlace('ArrowDown', at('d', 2), targets, 'd')).toBeUndefined()
})

it('leaves an empty column again', () => {
  const lifted = { left: 900, top: 40, width: 250, height: HEIGHT }
  expect(nextPlace('ArrowLeft', lifted, targets, 'column-done')).toEqual({ x: 615, y: 38 })
  expect(nextPlace('ArrowDown', lifted, targets, 'column-done')).toBeUndefined()
})
