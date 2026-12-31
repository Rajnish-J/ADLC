import { expect, it } from 'vitest'
import { day, minute, words } from './format.ts'

it('writes names and times for people', () => {
  expect(words('awaiting_approval')).toBe('awaiting approval')
  expect(day('2026-12-22T09:05:30.000Z')).toBe('2026-12-22')
  expect(minute('2026-12-22T09:05:30.000Z')).toBe('2026-12-22 09:05 UTC')
})
