import { expect, it } from 'vitest'
import { APPEARANCE_SCRIPT, parseAppearance } from './appearance.ts'

it('reads the theme and font from saved preferences, and nothing it does not know', () => {
  expect(parseAppearance({ theme: 'dark', font: 'poppins', other: 1 })).toEqual({ theme: 'dark', font: 'poppins' })
  expect(parseAppearance({ theme: 'neon', font: 7 })).toEqual({ theme: undefined, font: undefined })
})

// The script runs as text in <head>, so it is run here the same way.
function firstPaint(stored: Record<string, string>, systemDark: boolean) {
  let dark = false
  const element = { classList: { toggle: (_: string, on: boolean) => (dark = on) }, dataset: {} as { font?: string } }
  new Function('document', 'localStorage', 'matchMedia', APPEARANCE_SCRIPT)(
    { documentElement: element },
    { getItem: (key: string) => stored[key] ?? null },
    () => ({ matches: systemDark }),
  )
  return [dark, element.dataset.font]
}

it.each<[Record<string, string>, boolean, boolean]>([
  [{}, false, false],
  [{}, true, true],
  [{ theme: 'system' }, true, true],
  [{ theme: 'light' }, true, false],
  [{ theme: 'dark' }, false, true],
])('with %j and a dark system %s, the page starts dark: %s', (stored, systemDark, dark) => {
  expect(firstPaint(stored, systemDark)[0]).toBe(dark)
})

it('applies the second font before the first paint', () => {
  expect(firstPaint({ font: 'poppins' }, false)[1]).toBe('poppins')
})
