import { expect, it } from 'vitest'
import { fromLocalDate, toLocalDate } from './calendarDate.ts'

it('keeps the day, whatever the time zone', () => {
  for (const date of ['2026-01-01', '2026-12-31', '2028-02-29']) {
    expect(toLocalDate(date).getHours()).toBe(0)
    expect(fromLocalDate(toLocalDate(date))).toBe(date)
  }
})
