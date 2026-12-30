import { bestChance, type BenchmarkTryStatus } from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import { chanceOf, resultsOf, type Pair } from './compare.js'

const pair = (a: number, ofA: number, b: number, ofB: number): Pair => ({ solved: [a, b], counted: [ofA, ofB] })
const chance = (...pairs: Pair[]) => chanceOf(pairs).chance

describe('the chance of a difference', () => {
  // The numbers of the exact test of Fisher, as R and SciPy give them.
  it.each([
    [pair(5, 5, 0, 5), 0.0079],
    [pair(4, 5, 1, 5), 0.2063],
    [pair(8, 10, 2, 10), 0.023],
    [pair(3, 3, 0, 3), 0.1],
    [pair(1, 9, 11, 14), 0.0028],
    [pair(3, 5, 3, 5), 1],
  ])('is that of the exact test for one task: %o', (one, expected) => {
    expect(chance(one)).toBeCloseTo(expected, 3)
  })

  it('is the same whichever setup comes first, and says which one did better', () => {
    expect(chance(pair(1, 5, 4, 5), pair(0, 3, 3, 3))).toBeCloseTo(chance(pair(4, 5, 1, 5), pair(3, 3, 0, 3)), 12)
    expect(chanceOf([pair(5, 5, 0, 5)]).isFirstBetter).toBe(true)
    expect(chanceOf([pair(0, 5, 5, 5)]).isFirstBetter).toBe(false)
  })

  it('gets smaller when more tasks say the same, and stays when a task says nothing', () => {
    const one = pair(3, 3, 0, 3)
    expect(chance(one, one)).toBeCloseTo(0.005, 6)
    expect(chance(one, pair(3, 3, 3, 3))).toBeCloseTo(0.1, 6)
    expect(chance(one, pair(0, 3, 0, 3))).toBeCloseTo(0.1, 6)
  })

  it('does not take a hard task that one setup tried more often for a worse setup', () => {
    // Both solve the easy task always and the hard one never. Added up, it is 9 of 10 against 1 of 10.
    expect(chance(pair(9, 9, 1, 1), pair(0, 1, 0, 9))).toBe(1)
  })

  it('is never below what the contracts say is possible', () => {
    for (const [tasks, tries] of [
      [1, 3],
      [1, 5],
      [2, 3],
      [4, 5],
    ] as const) {
      const all = Array.from({ length: tasks }, () => pair(tries, tries, 0, tries))
      expect(chance(...all)).toBeCloseTo(bestChance(tasks, tries), 9)
    }
  })

  it('holds for the largest benchmark there can be', () => {
    const all = Array.from({ length: 50 }, () => pair(10, 20, 10, 20))
    expect(chance(...all)).toBeCloseTo(1, 6)
  })
})

type Said = BenchmarkTryStatus | [BenchmarkTryStatus, number]
const tries = (taskId: string, setupId: string, ...all: Said[]) =>
  all.map((one) => {
    const [status, workingMs] = Array.isArray(one) ? one : [one, null]
    return { taskId, setupId, status, workingMs }
  })
const times = (count: number, status: BenchmarkTryStatus) => Array.from({ length: count }, () => status)

describe('the results', () => {
  it('count what says something, and show the rest apart', () => {
    const { cells, setups } = resultsOf(
      ['t'],
      ['a'],
      tries('t', 'a', ['solved', 100], ['unsolved', 400], ['stopped_by_rule', 200], 'broken', 'skipped', 'waiting'),
    )
    const cell = {
      solved: 1,
      counted: 3,
      stoppedByRule: 1,
      broken: 1,
      skipped: 1,
      open: 1,
      medianMs: 200,
      shortestMs: 100,
      longestMs: 400,
    }
    expect(cells).toEqual([{ taskId: 't', setupId: 'a', ...cell }])
    expect(setups).toEqual([{ setupId: 'a', ...cell, worstTask: 1 / 3, bestTask: 1 / 3 }])
  })

  it('show how far the tasks are apart, and nothing where nothing is known', () => {
    const { setups } = resultsOf(
      ['easy', 'hard', 'new'],
      ['a', 'b'],
      [
        ...tries('easy', 'a', 'solved', 'solved'),
        ...tries('hard', 'a', 'unsolved', 'solved'),
        ...tries('new', 'a', 'waiting'),
      ],
    )
    expect(setups[0]).toMatchObject({ worstTask: 0.5, bestTask: 1, medianMs: null })
    expect(setups[1]).toMatchObject({ counted: 0, worstTask: null, bestTask: null })
  })

  it('conclude nothing when a task has too few tries that count', () => {
    const { comparisons } = resultsOf(
      ['t', 'u'],
      ['a', 'b'],
      [
        ...tries('t', 'a', ...times(5, 'solved')),
        ...tries('t', 'b', ...times(5, 'unsolved')),
        ...tries('u', 'a', ...times(5, 'solved')),
        ...tries('u', 'b', ...times(2, 'unsolved'), ...times(3, 'broken')),
      ],
    )
    expect(comparisons).toEqual([{ setupIds: ['a', 'b'], kind: 'too_few', better: null, chance: null }])
  })

  it('tell a difference from what can be chance', () => {
    const of = (b: number) =>
      resultsOf(
        ['t'],
        ['a', 'b'],
        [
          ...tries('t', 'a', ...times(5, 'unsolved')),
          ...tries('t', 'b', ...times(b, 'solved'), ...times(5 - b, 'stopped_by_rule')),
        ],
      ).comparisons[0]!
    expect(of(5)).toMatchObject({ kind: 'different', better: 'b' })
    expect(of(3)).toMatchObject({ kind: 'unclear', better: null })
    expect(of(3).chance).toBeCloseTo(0.1667, 3)
  })

  it('are more careful with every setup that is compared', () => {
    const solved = { a: 5, b: 0, c: 5 }
    const all = Object.entries(solved).flatMap(([id, count]) =>
      tries('t', id, ...times(count, 'solved'), ...times(5 - count, 'unsolved')),
    )
    const { comparisons } = resultsOf(['t'], ['a', 'b', 'c'], all)
    expect(comparisons.map(({ setupIds, kind }) => [setupIds.join(), kind])).toEqual([
      ['a,b', 'different'],
      ['a,c', 'unclear'],
      ['b,c', 'different'],
    ])
    // Three comparisons, so the smallest chance counts three times.
    expect(comparisons.map(({ chance }) => Number(chance!.toFixed(4)))).toEqual([0.0238, 1, 0.0238])
  })
})
