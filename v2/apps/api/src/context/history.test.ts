import { expect, it } from 'vitest'
import { changedTogether, filesOfCommits } from './history.js'

it('reads the files of each commit', () => {
  expect(filesOfCommits('\u0001\0\na.ts\0b ä.ts\0\u0001\0\u0001\0\na.ts\0')).toEqual([['a.ts', 'b ä.ts'], [], ['a.ts']])
  expect(filesOfCommits('')).toEqual([])
})

it('says which files change together, from the second time on', () => {
  const big = Array.from({ length: 31 }, (_, i) => `${i}.ts`)
  const commits = [['b.ts', 'a.ts', 'gone.ts'], ['a.ts', 'b.ts', 'c.ts', 'gone.ts'], ['a.ts', 'c.ts', 'x.ts'], big, big]
  const edges = changedTogether(commits, new Set(['a.ts', 'b.ts', 'c.ts', 'x.ts', ...big]))
  expect(edges.map(({ fromPath, toPath, times }) => [fromPath, toPath, times])).toEqual([
    ['a.ts', 'b.ts', 2],
    ['a.ts', 'c.ts', 2],
  ])
})
