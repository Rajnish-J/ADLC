// Which files matter for a task, best first, and how each was found. Several searches put files forward: by words, by
// path, by name and by meaning. Their rankings are joined as in the memory search, and the relations of the best files
// lead to others.
import type { ContextPurpose } from '@adlc/contracts'
import { languageOf } from './reader.js'
import type { Edge } from './relations.js'
import type { CodeStore, FileHit } from './store.js'
import type { TaskWords } from './task.js'
import { wordsOf } from './words.js'

/** How a file was found. The reasons that people read are made from this. */
export type Found =
  | { by: 'named'; what: string }
  | { by: 'changed' }
  | { by: 'words' | 'path'; words: string[] }
  | { by: 'meaning' }
  /** `forward` when the relation goes from the other file to this one. */
  | { by: 'relation'; edge: Edge; other: string; forward: boolean }

export interface RankedFile {
  path: string
  score: number
  found: Found[]
}

export interface Ranking {
  files: RankedFile[]
  /** What each word of the task is worth in this repository: the rarer, the more. */
  weights: Map<string, number>
}

/** The numbers of the search. `npm run context:eval` measures what a change of them does. */
export interface Tuning {
  /** Files that each search puts forward. */
  candidates: number
  /** Reciprocal-rank fusion: the smaller, the more the first places count. */
  rankOffset: number
  /** A word that is in more of the pieces says nothing about any of them. */
  common: number
  /** How much each search counts. A name in the task is hardly ever chance. */
  words: number
  path: number
  meaning: number
  named: number
  changed: number
  /** What a text such as a README counts, against code. A task is prose too, so its words are in every one. */
  prose: number
  /** What a file gains that changed often before. */
  often: number
  /** The files whose relations are followed, and how far. */
  seeds: number
  steps: number
  /** What a file passes on, by the kind of the relation: from the file to its neighbour, and against the arrow. */
  passedOn: Record<Edge['kind'], [forward: number, back: number]>
  /** The part of it for a relation that is only likely. */
  likely: number
  /** In so many commits, two files belong together for sure. */
  timesFull: number
  /** In a review, what a changed file leads to matters more than what is written like the task. */
  review: number
}

export const TUNING: Tuning = {
  candidates: 100,
  rankOffset: 5,
  common: 0.5,
  words: 1,
  path: 1,
  meaning: 1,
  named: 1,
  changed: 3,
  prose: 0.1,
  often: 0.6,
  seeds: 30,
  steps: 2,
  passedOn: {
    imports: [0.25, 0.15],
    calls: [0.35, 0.3],
    tests: [0.5, 0.5],
    routes_to: [0.5, 0.5],
    uses_table: [0.3, 0.15],
    changes_with: [0.5, 0.5],
  },
  likely: 0.5,
  timesFull: 5,
  review: 1.5,
}

const WORDS_MAX = 40
const COMMON_IN_PATHS = 0.2

export interface RankOptions {
  purpose: ContextPurpose
  /** For a review: the files that it is about. */
  changed?: string[]
  vector?: number[] | null
  tuning?: Tuning
}

export async function rankFiles(
  store: CodeStore,
  { words, names, paths }: TaskWords,
  { purpose, changed = [], vector = null, tuning = TUNING }: RankOptions,
): Promise<Ranking> {
  const all = await store.paths()
  const known = new Set(all)
  const { pieces, of } = await store.frequency([...words.keys()])
  const there = [...words].flatMap(([word, weight]) => {
    const count = of.get(word) ?? 0
    return count > 0 ? [{ word, count, weight: weight * Math.log(1 + (pieces - count + 0.5) / (count + 0.5)) }] : []
  })
  const telling = there.filter(({ count }) => count <= Math.max(tuning.common * pieces, 3))
  const weights = new Map(
    // In a small repository, every word of the task can be a common one.
    (telling.length > 0 ? telling : there)
      .sort((a, b) => b.weight - a.weight || (a.word < b.word ? -1 : 1))
      .slice(0, WORDS_MAX)
      .map(({ word, weight }) => [word, weight]),
  )

  const files = new Map<string, RankedFile>()
  const changes = await store.changes()
  const factor = (path: string) =>
    (languageOf(path) ? 1 : tuning.prose) * (1 + tuning.often * Math.log(1 + (changes.get(path) ?? 0)))
  const add = (path: string, plain: number, found: Found) => {
    const file = files.get(path)
    // Someone asked for these, whatever they are.
    const score = found.by === 'named' || found.by === 'changed' ? plain : plain * factor(path)
    if (!file) files.set(path, { path, score, found: [found] })
    else {
      file.score += score
      file.found.push(found)
    }
  }
  const addList = (hits: FileHit[], weight: number, found: (path: string) => Found) =>
    hits.forEach(({ path }, i) => add(path, (weight * tuning.rankOffset) / (tuning.rankOffset + i), found(path)))

  if (weights.size > 0) {
    const rarest = [...weights.keys()]
    addList(await store.byWords(weights, tuning.candidates), tuning.words, () => ({ by: 'words', words: rarest }))
    const inPath = new Map<string, string[]>()
    addList(byPath(all, weights, inPath).slice(0, tuning.candidates), tuning.path, (path) => ({
      by: 'path',
      words: inPath.get(path)!,
    }))
  }
  if (vector) addList(await store.byMeaning(vector, tuning.candidates), tuning.meaning, () => ({ by: 'meaning' }))

  for (const path of paths) {
    const named = all.filter((one) => one === path || one.endsWith(`/${path}`))
    // `index.ts` is the name of too many.
    for (const one of named) add(one, tuning.named / named.length, { by: 'named', what: path })
  }
  const defined = names.size > 0 ? await store.byNames([...names]) : []
  const times = new Map<string, number>()
  for (const { name } of defined) times.set(name, (times.get(name) ?? 0) + 1)
  for (const { path, name } of defined) add(path, tuning.named / times.get(name)!, { by: 'named', what: name })
  for (const path of changed) if (known.has(path)) add(path, tuning.changed, { by: 'changed' })

  await follow(store, files, add, tuning, purpose === 'review' ? tuning.review : 1)
  return { files: [...files.values()].sort(byScore), weights }
}

const byScore = (a: { score: number; path: string }, b: { score: number; path: string }) =>
  b.score - a.score || (a.path < b.path ? -1 : 1)

/** The files with words of the task in their path. The name of the file counts more than its folders. */
function byPath(all: string[], weights: ReadonlyMap<string, number>, found: Map<string, string[]>): FileHit[] {
  const read = all.map((path) => {
    const parts = path.split('/')
    return { path, name: new Set(wordsOf(parts.at(-1)!)), folders: new Set(wordsOf(parts.slice(0, -1).join(' '))) }
  })
  // The folder that everything is in says nothing.
  const usual = (word: string) =>
    read.filter(({ name, folders }) => name.has(word) || folders.has(word)).length >
    Math.max(COMMON_IN_PATHS * all.length, 3)
  const telling = [...weights.keys()].filter((word) => !usual(word))
  const hits = read.flatMap(({ path, name, folders }) => {
    const words = telling.filter((word) => name.has(word) || folders.has(word))
    if (words.length === 0) return []
    found.set(path, words)
    const score = words.reduce((sum, word) => sum + weights.get(word)! * (name.has(word) ? 1 : 0.5), 0)
    // A long name has a word by chance more often.
    return [{ path, score: score / Math.sqrt(name.size + folders.size / 2) }]
  })
  return hits.sort(byScore)
}

/** Passes a part of the score of the best files on to those they are related with, and from there once more. */
async function follow(
  store: CodeStore,
  files: ReadonlyMap<string, RankedFile>,
  add: (path: string, score: number, found: Found) => void,
  { seeds: most, steps, passedOn, likely, timesFull }: Tuning,
  factor: number,
): Promise<void> {
  const done = new Set<string>()
  let seeds = [...files.values()]
    .sort(byScore)
    .slice(0, most)
    .map(({ path, score }) => ({ path, score }))
  for (let step = 0; step < steps && seeds.length > 0; step++) {
    const from = new Map(seeds.map(({ path, score }) => [path, score]))
    for (const path of from.keys()) done.add(path)
    const edges = await store.edges([...from.keys()])

    // Between two files, the strongest relation counts, not how many there are.
    const best = new Map<string, { score: number; path: string; found: Found }>()
    const reach = new Map<string, number>()
    for (const edge of edges) {
      if (edge.fromPath === edge.toPath) continue
      const [forward, back] = passedOn[edge.kind]
      const sure =
        (edge.certainty === 'likely' ? likely : 1) *
        (edge.kind === 'changes_with' ? Math.min(edge.times / timesFull, 1) : 1)
      for (const [other, path, part, isForward] of [
        [edge.fromPath, edge.toPath, forward, true],
        [edge.toPath, edge.fromPath, back, false],
      ] as const) {
        if (!from.has(other)) continue
        const key = `${other}\n${path}`
        const known = best.get(key)
        if (!known) reach.set(other, (reach.get(other) ?? 0) + 1)
        const score = from.get(other)! * part * sure
        if (!known || score > known.score) {
          best.set(key, { score, path, found: { by: 'relation', edge, other, forward: isForward } })
        }
      }
    }
    const passed = [...best].map(([key, { score, path, found }]) => {
      // What a file with hundreds of neighbours leads to is chance.
      const many = Math.sqrt(Math.max(reach.get(key.split('\n')[0]!)! / 4, 1))
      return { score: (factor * score) / many, path, found }
    })
    const next = new Map<string, number>()
    // The strongest first, so that this is the reason people read.
    for (const { score, path, found } of passed.sort(byScore)) {
      add(path, score, found)
      if (!done.has(path)) next.set(path, (next.get(path) ?? 0) + score)
    }
    seeds = [...next]
      .map(([path, score]) => ({ path, score }))
      .sort(byScore)
      .slice(0, most)
  }
}
