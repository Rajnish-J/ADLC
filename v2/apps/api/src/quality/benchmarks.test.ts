import { expect, it } from 'vitest'
import { orderOf } from './benchmarks.js'

it('tries each task with each setup before it tries again, and changes which setup goes first', () => {
  const order = orderOf(['t', 'u'], ['a', 'b'], 2)
  expect(order.map(({ number, taskId, setupId }) => `${number}${taskId}${setupId}`)).toEqual([
    '1ta',
    '1tb',
    '1ub',
    '1ua',
    '2tb',
    '2ta',
    '2ua',
    '2ub',
  ])
  expect(order.map(({ seq }) => seq)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
})
