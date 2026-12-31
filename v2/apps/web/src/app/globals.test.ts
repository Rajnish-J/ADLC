// The text colors of the design tokens meet WCAG AA (4.5:1) in both themes.
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const css = readFileSync(new URL('./globals.css', import.meta.url), 'utf8')

/** Relative luminance of `oklch(L C H)`. */
function luminance(l: number, c: number, h: number): number {
  const a = c * Math.cos((h * Math.PI) / 180)
  const b = c * Math.sin((h * Math.PI) / 180)
  const cube = (x: number, y: number) => (l + x * a + y * b) ** 3
  const long = cube(0.3963377774, 0.2158037573)
  const medium = cube(-0.1055613458, -0.0638541728)
  const short = cube(-0.0894841775, -1.291485548)
  const clamp = (value: number) => Math.min(1, Math.max(0, value))
  return (
    0.2126 * clamp(4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short) +
    0.7152 * clamp(-1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short) +
    0.0722 * clamp(-0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short)
  )
}

function tokens(selector: string): Record<string, number> {
  const block = css.slice(css.indexOf(`\n${selector} {`)).split('}')[0]!
  const found = block.matchAll(/--([a-z-]+): oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/g)
  return Object.fromEntries([...found].map(([, name, l, c, h]) => [name!, luminance(+l!, +c!, +h!)]))
}

const PAIRS = [
  ['foreground', 'background'],
  ['foreground', 'sidebar'],
  ['card-foreground', 'card'],
  ['muted-foreground', 'background'],
  ['muted-foreground', 'card'],
  ['muted-foreground', 'sidebar'],
  ['primary-foreground', 'primary'],
  ['popover-foreground', 'popover'],
  ['secondary-foreground', 'secondary'],
  ['accent-foreground', 'accent'],
  ['destructive', 'background'],
  ['destructive', 'card'],
]

it.each([':root', '.dark'])('%s text is readable', (selector) => {
  const color = tokens(selector)
  const low = PAIRS.map(([text, surface]) => {
    const [light, dark] = [color[text!]!, color[surface!]!].sort((a, b) => b - a)
    return { pair: `${text} on ${surface}`, ratio: (light! + 0.05) / (dark! + 0.05) }
  }).filter(({ ratio }) => !(ratio >= 4.5))
  expect(low).toEqual([])
})
