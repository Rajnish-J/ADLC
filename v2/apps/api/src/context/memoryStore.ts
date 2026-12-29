// The index in memory, for the tests and for measuring how good the search is (evaluation/). It ranks as Postgres does.
import type { CodeStore, FileContent, FileHit } from './store.js'
import { MIN_SIMILARITY, NAME_WEIGHT, OTHER_PIECES, PIECES_PER_FILE, TEXT_WEIGHT } from './store.js'
import { readCode } from './reader.js'
import { isConfigFile, relationsOf, type Edge } from './relations.js'
import { vectorOf } from './words.js'

/** A file that was read, with the words of its pieces. It belongs to the text, so it can be used for many commits. */
export interface ReadFile extends Omit<FileContent, 'path'> {
  facts: Awaited<ReturnType<typeof readCode>>['facts']
  /** For each piece, what `ts_rank` gives for each of its words. */
  ranks: Map<string, number>[]
}

/** `ts_rank` for one word, as in tsrank.c: each further place adds less. */
function rankOf(places: string[]): number {
  const weights = places.map((place): number => (place.endsWith('A') ? NAME_WEIGHT : TEXT_WEIGHT))
  const best = Math.max(...weights)
  const at = weights.indexOf(best)
  const sum = weights.reduce((total, weight, i) => total + weight / (i + 1) ** 2, 0)
  return (best + sum - best / (at + 1) ** 2) / 1.64493406685
}

export async function readFile(path: string, sha: string, text: string): Promise<ReadFile> {
  const { symbols, pieces, facts } = await readCode(path, text)
  const lines = text.split('\n')
  const ranks = pieces.map(({ startLine, endLine }) => {
    const vector = vectorOf(
      lines.slice(startLine - 1, endLine).join('\n'),
      symbols.filter((one) => one.startLine >= startLine && one.startLine <= endLine).map(({ name }) => name),
    )
    return new Map(
      [...vector.matchAll(/'([^']+)':([\dA,]+)/g)].map(([, word, places]) => [word!, rankOf(places!.split(','))]),
    )
  })
  return { sha, text, symbols, pieces, facts, ranks }
}

/** As the operator `<=>` of pgvector, but the other way round: 1 is the same direction. */
function likeness(a: readonly number[], b: readonly number[]): number {
  let product = 0
  let first = 0
  let second = 0
  for (let i = 0; i < a.length; i++) {
    product += a[i]! * b[i]!
    first += a[i]! ** 2
    second += b[i]! ** 2
  }
  return first === 0 || second === 0 ? 0 : product / Math.sqrt(first * second)
}

/** @param vectors The vectors of the pieces of each text, by its hash. */
export async function memoryStore(
  files: ReadonlyMap<string, ReadFile>,
  history: Edge[] = [],
  vectors: ReadonlyMap<string, number[][]> = new Map(),
): Promise<CodeStore> {
  const paths = [...files.keys()].sort()
  const configs = new Map(paths.filter(isConfigFile).map((path) => [path, files.get(path)!.text]))
  const read = paths.map((path) => ({ path, facts: files.get(path)!.facts, symbols: files.get(path)!.symbols }))
  const all = [...(await relationsOf(read, new Set(paths), configs)), ...history]
  const unique = [...new Map([...files.values()].map((file) => [file.sha, file])).values()]
  const changes = new Map<string, number>()
  for (const { fromPath, toPath, times } of history)
    for (const path of [fromPath, toPath]) changes.set(path, Math.max(changes.get(path) ?? 0, times))
  return {
    changes: async () => changes,
    paths: async () => paths,
    async frequency(words) {
      const of = new Map(words.map((word) => [word, 0]))
      let pieces = 0
      for (const { ranks } of unique) {
        pieces += ranks.length
        for (const rank of ranks) for (const word of words) if (rank.has(word)) of.set(word, of.get(word)! + 1)
      }
      return { pieces, of }
    },
    async byWords(weights, limit) {
      const hits: FileHit[] = []
      for (const path of paths) {
        const scores = files.get(path)!.ranks.map((rank) => {
          let score = 0
          for (const [word, weight] of weights) score += weight * (rank.get(word) ?? 0)
          return score
        })
        const best = Math.max(0, ...scores)
        const sum = scores.reduce((total, score) => total + score, 0)
        if (best > 0) hits.push({ path, score: best + OTHER_PIECES * (sum - best) })
      }
      return hits.sort((a, b) => b.score - a.score).slice(0, limit)
    },
    async byMeaning(vector, limit) {
      const pieces = unique
        .flatMap(({ sha }) => (vectors.get(sha) ?? []).map((one) => ({ sha, score: likeness(one, vector) })))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit * PIECES_PER_FILE)
      const best = new Map<string, number>()
      for (const { sha, score } of pieces) if (score >= MIN_SIMILARITY && !best.has(sha)) best.set(sha, score)
      return paths
        .flatMap((path) => {
          const score = best.get(files.get(path)!.sha)
          return score === undefined ? [] : [{ path, score }]
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
    },
    async byNames(names) {
      const wanted = new Set(names)
      return paths.flatMap((path) => {
        const found = new Set(files.get(path)!.symbols.map(({ name }) => name.toLowerCase()))
        return [...found].filter((name) => wanted.has(name)).map((name) => ({ path, name }))
      })
    },
    async edges(of) {
      const wanted = new Set(of)
      return all.filter(({ fromPath, toPath }) => wanted.has(fromPath) || wanted.has(toPath))
    },
    async read(of) {
      return of.flatMap((path) => {
        const file = files.get(path)
        return file ? [{ path, ...file }] : []
      })
    },
  }
}
