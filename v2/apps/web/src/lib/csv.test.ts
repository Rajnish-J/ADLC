import { expect, it } from 'vitest'
import { toCsv } from './csv.ts'

it('puts quotes around what a table would split, and leaves out what is not known', () => {
  expect(toCsv([['a, b', 'say "yes"', 'two\nlines', null, 0.5]])).toBe('"a, b","say ""yes""","two\nlines",,0.5\r\n')
})

it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\t=1'])('does not let %j be a formula', (text) => {
  expect(toCsv([[text, -1]])).toBe(`'${text},-1\r\n`)
})
