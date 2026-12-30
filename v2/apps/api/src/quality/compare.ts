// What the tries of a benchmark say: how each setup did on each task, and whether a difference between two of them is more
// than chance. It knows neither runs nor people. The rules are in ADR 0013.
import {
  BENCHMARK_CHANCE_MAX,
  BENCHMARK_TRIES_MIN,
  type BenchmarkComparison,
  type BenchmarkResults,
  type BenchmarkTry,
} from '@adlc/contracts'

type Try = Pick<BenchmarkTry, 'taskId' | 'setupId' | 'status' | 'workingMs'>
type Cell = Omit<BenchmarkResults['cells'][number], 'taskId' | 'setupId'>

function median(sorted: readonly number[]): number | null {
  if (sorted.length === 0) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle]! : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2)
}

function cellOf(tries: readonly Try[]): Cell {
  const of = (...statuses: Try['status'][]) => tries.filter(({ status }) => statuses.includes(status))
  const counted = of('solved', 'unsolved', 'stopped_by_rule')
  const times = counted.flatMap(({ workingMs }) => (workingMs === null ? [] : [workingMs])).sort((a, b) => a - b)
  return {
    solved: of('solved').length,
    counted: counted.length,
    stoppedByRule: of('stopped_by_rule').length,
    broken: of('broken').length,
    skipped: of('skipped').length,
    open: of('waiting', 'running').length,
    medianMs: median(times),
    shortestMs: times[0] ?? null,
    longestMs: times.at(-1) ?? null,
  }
}

/** The tries of two setups at one task. */
export interface Pair {
  solved: [number, number]
  counted: [number, number]
}

function choose(from: number, take: number): number {
  let ways = 1
  for (let at = 1; at <= take; at++) ways = (ways * (from - take + at)) / at
  return ways
}

/** How likely each number of solved tries of the first setup is, when both are as good and this many were solved. */
function byChance({ solved, counted: [first, second] }: Pair): number[] {
  const all = solved[0] + solved[1]
  const total = choose(first + second, all)
  return Array.from({ length: first + 1 }, (_, count) =>
    count > all || all - count > second ? 0 : (choose(first, count) * choose(second, all - count)) / total,
  )
}

/**
 * How often chance alone makes a difference at least as unlikely as this one, when both setups are as good as each other.
 * Each task is compared with itself, so a hard task does not count against the setup that tried it. With one task it is
 * the exact test of Fisher.
 */
export function chanceOf(pairs: readonly Pair[]): { chance: number; isFirstBetter: boolean } {
  let spread = [1]
  for (const pair of pairs) {
    const one = byChance(pair)
    const next = new Array<number>(spread.length + one.length - 1).fill(0)
    for (const [a, p] of spread.entries()) for (const [b, q] of one.entries()) next[a + b]! += p * q
    spread = next
  }
  const seen = pairs.reduce((sum, { solved }) => sum + solved[0], 0)
  const expected = spread.reduce((sum, p, count) => sum + p * count, 0)
  // Two equally likely numbers can differ in the last digits.
  const limit = spread[seen]! * (1 + 1e-9)
  const chance = spread.reduce((sum, p) => (p <= limit ? sum + p : sum), 0)
  return { chance: Math.min(1, chance), isFirstBetter: seen > expected }
}

/** Raises each chance by how many comparisons there are, as Holm does: with many, one looks good by chance. */
function raised(chances: readonly number[]): number[] {
  const order = chances.map((_, at) => at).sort((a, b) => chances[a]! - chances[b]!)
  const result = new Array<number>(chances.length)
  let highest = 0
  for (const [rank, at] of order.entries()) {
    highest = Math.max(highest, Math.min(1, chances[at]! * (chances.length - rank)))
    result[at] = highest
  }
  return result
}

export function resultsOf(
  taskIds: readonly string[],
  setupIds: readonly string[],
  tries: readonly Try[],
): BenchmarkResults {
  const cells = taskIds.flatMap((taskId) =>
    setupIds.map((setupId) => ({
      taskId,
      setupId,
      ...cellOf(tries.filter((one) => one.taskId === taskId && one.setupId === setupId)),
    })),
  )
  const setups = setupIds.map((setupId) => {
    const shares = cells
      .filter((cell) => cell.setupId === setupId && cell.counted > 0)
      .map(({ solved, counted }) => solved / counted)
    return {
      setupId,
      ...cellOf(tries.filter((one) => one.setupId === setupId)),
      worstTask: shares.length > 0 ? Math.min(...shares) : null,
      bestTask: shares.length > 0 ? Math.max(...shares) : null,
    }
  })

  const found = setupIds.flatMap((first, at) =>
    setupIds.slice(at + 1).map((second) => {
      const pairs = taskIds.map((taskId): Pair => {
        const of = (setupId: string) => cells.find((cell) => cell.taskId === taskId && cell.setupId === setupId)!
        const [a, b] = [of(first), of(second)]
        return { solved: [a.solved, b.solved], counted: [a.counted, b.counted] }
      })
      const isEnough = pairs.every(({ counted }) => Math.min(...counted) >= BENCHMARK_TRIES_MIN)
      return { setupIds: [first, second] as [string, string], ...(isEnough ? chanceOf(pairs) : { chance: null }) }
    }),
  )
  const chances = raised(found.flatMap(({ chance }) => (chance === null ? [] : [chance])))
  const comparisons = found.map((one): BenchmarkComparison => {
    if (one.chance === null) return { setupIds: one.setupIds, kind: 'too_few', better: null, chance: null }
    const chance = chances.shift()!
    const isDifferent = chance < BENCHMARK_CHANCE_MAX
    const better = isDifferent ? one.setupIds[one.isFirstBetter ? 0 : 1] : null
    return { setupIds: one.setupIds, kind: isDifferent ? 'different' : 'unclear', better, chance }
  })
  return { cells, setups, comparisons }
}
