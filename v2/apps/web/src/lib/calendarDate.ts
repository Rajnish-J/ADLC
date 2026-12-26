// Calendar dates such as 2026-12-31. They have no time zone, so they never go through UTC.
const two = (value: number) => String(value).padStart(2, '0')

/** Midnight of that day where the person is, which is what a calendar works with. */
export function toLocalDate(date: string): Date {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(year!, month! - 1, day)
}

export const fromLocalDate = (date: Date): string =>
  `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
