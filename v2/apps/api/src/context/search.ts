// Finding code by a question, and what is around one place. Both only read the index.
import type { CodeNeighbour, CodeSearchHit, CodeSymbol } from '@adlc/contracts'
import { placesOf, reasonsOf, signatureOf, type Place } from './pack.js'
import { rankFiles } from './rank.js'
import { nameOf, type Edge } from './relations.js'
import type { CodeStore, FileContent } from './store.js'
import { understand, type TaskWords } from './task.js'

/** More than this is a list that nobody reads. */
const NEIGHBOURS_MAX = 200

/** What the question says. When it is one name and nothing else, such as `charge` or `Payments.charge`, it is code. */
function wordsOfQuestion(question: string): TaskWords {
  const task = understand(question)
  const name = /^(?:[\w$]+[.#])*([A-Za-z_$][\w$]*)$/.exec(question.trim())?.[1]
  return name ? { ...task, names: new Set([...task.names, name.toLowerCase()]) } : task
}

/** The best place of each file that was found, and every place that the question names. Best first. */
export async function findCode(
  store: CodeStore,
  question: string,
  { limit, vector }: { limit: number; vector: number[] | null },
): Promise<CodeSearchHit[]> {
  const task = wordsOfQuestion(question)
  const { files, weights } = await rankFiles(store, task, { purpose: 'plan', vector })
  // Only what was found itself. What it leads to is a question of its own.
  const found = files.filter(({ found }) => found.some(({ by }) => by !== 'relation')).slice(0, limit)
  const contents = new Map((await store.read(found.map(({ path }) => path))).map((file) => [file.path, file]))
  const named: CodeSearchHit[] = []
  const others: CodeSearchHit[] = []
  for (const ranked of found) {
    const file = contents.get(ranked.path)
    if (!file) continue
    const places = placesOf(file, ranked, weights, task)
    const isNamed = ({ symbol }: Place) => symbol !== null && task.names.has(symbol.name.toLowerCase())
    const exact = places.filter(isNamed)
    for (const place of exact.length > 0 ? exact : places.slice(0, 1)) {
      const { symbol, startLine, endLine } = place
      const hit: CodeSearchHit = {
        path: file.path,
        blobSha: file.sha,
        startLine,
        endLine,
        symbol: symbol && nameOf(symbol),
        kind: symbol?.kind ?? null,
        signature: signatureOf(place),
        ...reasonsOf(ranked, place, task, false),
      }
      ;(exact.length > 0 ? named : others).push(hit)
    }
  }
  // With its class, it can only be that one.
  const asked = question.trim().replace('#', '.').toLowerCase()
  const isAsked = ({ symbol }: CodeSearchHit) => symbol?.toLowerCase() === asked
  return [...named.filter(isAsked), ...named.filter((hit) => !isAsked(hit)), ...others].slice(0, limit)
}

export interface Around {
  file: FileContent
  neighbours: CodeNeighbour[]
  truncated: boolean
}

/** Whether something is said about a symbol, or about one of its methods. */
const isAbout = (name: string, symbol: string) => name === symbol || name.startsWith(`${symbol}.`)

/** Said about a whole file, and so about everything in it. */
const ABOUT_FILES = new Set<Edge['kind']>(['tests', 'changes_with'])

const ORDER: Edge['kind'][] = ['calls', 'routes_to', 'uses_table', 'tests', 'imports', 'changes_with']

/** What a file, or one symbol of it, is related with. Null when the file is not in the index. */
export async function aroundPlace(store: CodeStore, path: string, symbol: string | null): Promise<Around | null> {
  const [file] = await store.read([path])
  if (!file) return null
  const related = (await store.edges([path])).flatMap((edge) => {
    const sides: { direction: 'in' | 'out'; own: string; path: string; symbol: string }[] = []
    if (edge.fromPath === path) {
      sides.push({ direction: 'out', own: edge.fromSymbol, path: edge.toPath, symbol: edge.toSymbol })
    }
    if (edge.toPath === path) {
      sides.push({ direction: 'in', own: edge.toSymbol, path: edge.fromPath, symbol: edge.fromSymbol })
    }
    return sides
      .filter(({ own }) => symbol === null || isAbout(own, symbol) || (own === '' && ABOUT_FILES.has(edge.kind)))
      .map((side) => ({ edge, ...side }))
  })
  related.sort(
    (a, b) =>
      ORDER.indexOf(a.edge.kind) - ORDER.indexOf(b.edge.kind) ||
      (a.edge.certainty === b.edge.certainty ? 0 : a.edge.certainty === 'certain' ? -1 : 1) ||
      b.edge.times - a.edge.times ||
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  )
  const listed = related.slice(0, NEIGHBOURS_MAX)
  const others = await store.read([...new Set(listed.map((one) => one.path))])
  const byPath = new Map(others.map((one) => [one.path, one]))
  const neighbours = listed.flatMap(({ edge, direction, own, ...other }): CodeNeighbour[] => {
    const there = byPath.get(other.path)
    // A folder that the project leaves out since the index was made.
    if (!there) return []
    const at = there.symbols.find((one) => nameOf(one) === other.symbol)
    return [
      {
        kind: edge.kind,
        direction,
        path: other.path,
        blobSha: there.sha,
        symbol: other.symbol || null,
        lines: at ? { start: at.startLine, end: at.endLine } : null,
        of: own || null,
        certainty: edge.certainty,
        times: edge.kind === 'changes_with' ? edge.times : 0,
      },
    ]
  })
  return { file, neighbours, truncated: related.length > listed.length }
}

export const symbolsOf = ({ symbols }: FileContent): Omit<CodeSymbol, 'path'>[] =>
  symbols.map(({ name, container, kind, signature, startLine, endLine, exported }) => ({
    name,
    container,
    kind,
    signature,
    startLine,
    endLine,
    exported,
  }))
