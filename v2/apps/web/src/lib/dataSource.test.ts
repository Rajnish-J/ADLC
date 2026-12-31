import { expect, it } from 'vitest'
import { inSource, isOtherSource, parseDataSource, projectKeyOf } from './dataSource.ts'

it('is real unless mock was chosen', () => {
  expect([undefined, '', 'x', 'real', 'mock'].map(parseDataSource)).toEqual(['real', 'real', 'real', 'real', 'mock'])
})

it('shows only the demo project as mock data, and never as real data', () => {
  expect(['DEMO', 'DEMO2', 'SHOP'].map((key) => inSource('mock', key))).toEqual([true, false, false])
  expect(['DEMO', 'DEMO2', 'SHOP'].map((key) => inSource('real', key))).toEqual([false, true, true])
})

it('reads the project from the key of a story', () => {
  expect(projectKeyOf('DEMO-42')).toBe('DEMO')
})

it.each([
  ['real', '/projects/DEMO/code', true],
  ['real', '/projects/demo', true],
  ['mock', '/projects/SHOP', true],
  ['mock', '/projects/DEMO', false],
  ['mock', '/projects', false],
  ['real', '/', false],
] as const)('%s leaves %s: %s', (source, pathname, leaves) => {
  expect(isOtherSource(source, pathname)).toBe(leaves)
})
