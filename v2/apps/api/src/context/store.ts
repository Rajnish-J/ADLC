// What the search asks of the index. The platform answers from Postgres (dbStore.ts). The tests and the measurements
// answer from memory (memoryStore.ts), with the same rules, so they need no database.
import type { PieceRead, SymbolRead } from './reader.js'
import type { Edge } from './relations.js'

export interface FileHit {
  path: string
  /** Only good for comparing hits of the same search. */
  score: number
}

export interface FileContent {
  path: string
  sha: string
  text: string
  symbols: SymbolRead[]
  pieces: PieceRead[]
}

export interface CodeStore {
  /** Every file of the branch that is in the index, by path. */
  paths(): Promise<string[]>
  /** In how many pieces of the repository each word is, and how many pieces there are. */
  frequency(words: string[]): Promise<{ pieces: number; of: Map<string, number> }>
  /** The files with the best pieces for these words, each word with its weight. Best first. */
  byWords(weights: ReadonlyMap<string, number>, limit: number): Promise<FileHit[]>
  /** The files with the pieces that are most like the vector. Best first. */
  byMeaning(vector: number[], limit: number): Promise<FileHit[]>
  /** The files that define something with one of these names, in lower case. */
  byNames(names: string[]): Promise<{ path: string; name: string }[]>
  /** For files that changed with others: in how many commits, at least. */
  changes(): Promise<Map<string, number>>
  /** The relations from and to these files. */
  edges(paths: string[]): Promise<Edge[]>
  read(paths: string[]): Promise<FileContent[]>
}

/** How much a word counts in a piece: as a name that the piece defines, or anywhere else. */
export const NAME_WEIGHT = 1
export const TEXT_WEIGHT = 0.25
/** A file with several good pieces is better than one with a single one. This is what the others add. */
export const OTHER_PIECES = 0.15
/** Less alike than this is not related. */
export const MIN_SIMILARITY = 0.3
/** Pieces that the search by meaning looks at for each file it is asked for. */
export const PIECES_PER_FILE = 3
