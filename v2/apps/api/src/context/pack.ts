// Fills a budget with the best places of the best files: first the signatures of many, then the code of the most
// important ones. Every piece says why it is there, in words that are made from how it was found.
import type { CodePiece, ContextGroup, ContextPiece, ContextPurpose, MemoryPiece } from '@adlc/contracts'
import { CONTEXT_FRAME_TOKENS, estimateTokens, renderPiece } from '@adlc/core'
import type { Found, RankedFile, Ranking } from './rank.js'
import type { SymbolRead } from './reader.js'
import { isTestFile } from '@adlc/core'
import { nameOf } from './relations.js'
import type { CodeStore, FileContent } from './store.js'
import type { TaskWords } from './task.js'
import { wordsOf } from './words.js'

export interface Choice {
  path: string
  /** With its class. Empty for the whole file. */
  symbol: string
  choice: 'pin' | 'remove'
}

/** An item of the project's memory. The pinned ones come first, and then the best for the task. */
export interface MemoryText {
  id: string
  title: string
  content: string
  pinned: boolean
}

export interface Packed {
  pieces: ContextPiece[]
  /** The text of each piece, in the same order. */
  texts: string[]
  tokens: number
  leftOut: { count: number; places: string[] }
}

/** What each purpose needs: a plan needs to see many places, a change needs the code itself. Shares of the budget. */
const MIX: Record<ContextPurpose, { code: number; tests: number; memory: number }> = {
  plan: { code: 0.3, tests: 0.15, memory: 0.2 },
  implement: { code: 0.45, tests: 0.2, memory: 0.15 },
  review: { code: 0.55, tests: 0.25, memory: 0.1 },
}

/** Files that are looked at. More never fit. */
const FILES_MAX = 100
/** The best files are those that most likely change. */
const CHANGE_MAX = 10
/** The code of one place takes no more of the budget than this. */
const PLACE_SHARE = 0.2
/** Of one file, this many places at most, and none that is much worse than its best. */
const PLACES_MAX = 4
const PLACE_MIN = 0.5
const REASONS_MAX = 3
/** A file that scores less than this part of the best one is not missed when it is left out. */
const MISSED = 0.1
/** The first line of a place without a symbol. */
const SIGNATURE_MAX = 200
/** A name that so many files define does not say which one is meant. */
const SAME_NAME_MAX = 3

export interface Place {
  file: FileContent
  symbol: SymbolRead | null
  startLine: number
  endLine: number
  score: number
}

export async function pack(
  store: CodeStore,
  { files: ranked, weights }: Ranking,
  task: TaskWords,
  options: { purpose: ContextPurpose; budget: number; changed?: string[]; choices?: Choice[]; memory?: MemoryText[] },
): Promise<Packed> {
  const { purpose, budget, changed = [], choices = [], memory = [] } = options
  const mix = MIX[purpose]
  const removed = (path: string, symbol = '') =>
    choices.some((one) => one.choice === 'remove' && one.path === path && (one.symbol === '' || one.symbol === symbol))
  const pins = choices.filter(({ choice }) => choice === 'pin')
  const pinned = (path: string, symbol: string) => pins.some((one) => one.path === path && one.symbol === symbol)

  const all = new Map(ranked.map((file) => [file.path, file]))
  const wanted = ranked.filter(({ path }) => !removed(path))
  const looked = [...new Set([...pins.map(({ path }) => path), ...wanted.slice(0, FILES_MAX).map(({ path }) => path)])]
  const contents = new Map((await store.read(looked)).map((file) => [file.path, file]))
  const best = ranked[0]?.score ?? 1
  const defined = new Map<string, number>()
  for (const { symbols } of contents.values())
    for (const name of new Set(symbols.map((one) => one.name.toLowerCase())))
      defined.set(name, (defined.get(name) ?? 0) + 1)

  let left = budget - CONTEXT_FRAME_TOKENS
  const chosen: { piece: ContextPiece; text: string }[] = []
  const shares = { tests: mix.tests * left, decisions: mix.memory * left }

  // What people decided comes first: pinned memory, and then pinned places.
  const addMemory = (
    { id, title, content, pinned: isPinned }: MemoryText,
    reason: string,
    score: number,
    limit: number,
  ) => {
    const text = content.trim() || title
    const reasons = [reason]
    const said = { group: 'decisions', place: null, name: title, reasons, text, signatureOnly: false } as const
    const tokens = estimateTokens(`${renderPiece(said)}\n\n`)
    if (tokens > limit) return false
    const piece: MemoryPiece = {
      type: 'memory',
      group: 'decisions',
      memoryId: id,
      title,
      reasons,
      score,
      tokens,
      pinned: isPinned,
    }
    chosen.push({ piece, text })
    left -= tokens
    shares.decisions -= tokens
    return true
  }
  const unread: string[] = []
  for (const item of memory.filter((one) => one.pinned)) {
    if (!addMemory(item, 'pinned in the memory of the project', 1, left)) unread.push(item.title)
  }
  for (const item of memory.filter((one) => !one.pinned)) {
    addMemory(item, 'the memory of the project says this about the task', 0.5, Math.min(shares.decisions, left))
  }

  const groupOf = new Map<string, ContextGroup>()
  let changes = 0
  for (const { path, found } of wanted) {
    const direct = found.some(({ by }) => by !== 'relation')
    const isChange = purpose === 'review' ? changed.includes(path) : direct && changes < CHANGE_MAX
    if (isTestFile(path) && !(purpose === 'review' && isChange)) groupOf.set(path, 'tests')
    else if (isChange) {
      groupOf.set(path, 'change')
      changes++
    } else groupOf.set(path, 'know')
  }

  const used = new Map<string, { start: number; end: number; index: number }[]>()
  /** Adds the place when it fits, or gives a place that is there as a signature its code. */
  const add = (place: Place, how: 'signature' | 'code', limit = left): boolean => {
    const { file, symbol } = place
    const { path, sha } = file
    const name = symbol && nameOf(symbol)
    if (removed(path, name ?? '')) return false
    const taken = used.get(path) ?? []
    const known = taken.find(({ index }) => {
      const { piece } = chosen[index]!
      return (
        piece.type === 'code' &&
        piece.signatureOnly &&
        piece.symbol === name &&
        (name !== null || piece.startLine === place.startLine)
      )
    })
    const lines = file.text.split('\n')
    let [startLine, endLine] = [place.startLine, place.endLine]
    let text = signatureOf(place)
    if (how === 'code') {
      if (taken.some((one) => one !== known && one.start <= endLine && one.end >= startLine)) return false
      // A short place says it all in one line already.
      text = lines.slice(startLine - 1, endLine).join('\n')
      if (estimateTokens(text) > PLACE_SHARE * budget) {
        const part = bestPart(file, place, weights)
        if (!part) return false
        ;({ startLine, endLine } = part)
        text = lines.slice(startLine - 1, endLine).join('\n')
        if (estimateTokens(text) > PLACE_SHARE * budget) return false
      }
    } else if (known || taken.some((one) => one.start <= endLine && one.end >= startLine)) return false

    const ranking = all.get(path)
    const isPinned = pinned(path, name ?? '') || pinned(path, '')
    const { reasons, certainty } = reasonsOf(ranking, place, task, isPinned)
    const signatureOnly = how === 'signature'
    const group = groupOf.get(path) ?? (isTestFile(path) ? 'tests' : 'know')
    const said = { group, place: { path, startLine, endLine }, name, reasons, text, signatureOnly }
    const tokens = estimateTokens(`${renderPiece(said)}\n\n`)
    const more = tokens - (known ? chosen[known.index]!.piece.tokens : 0)
    if (more > Math.min(limit, left) || (group === 'tests' && !isPinned && more > shares.tests)) return false
    const score = Math.min(1, (ranking?.score ?? best) / best)
    const about = { group, reasons, score, tokens, pinned: isPinned, certainty }
    const piece: CodePiece = {
      type: 'code',
      path,
      startLine,
      endLine,
      blobSha: sha,
      symbol: name,
      signatureOnly,
      ...about,
    }
    if (known) {
      chosen[known.index] = { piece, text }
      known.start = startLine
      known.end = endLine
    } else {
      chosen.push({ piece, text })
      // A signature takes the lines of the whole symbol, so that nothing in it is there twice.
      used.set(path, [...taken, { start: startLine, end: endLine, index: chosen.length - 1 }])
    }
    left -= more
    if (group === 'tests') shares.tests -= more
    return true
  }

  for (const { path, symbol } of pins) {
    const file = contents.get(path)
    if (!file) continue
    const place = symbol === '' ? placesOf(file, all.get(path), weights, task)[0] : symbolAt(file, symbol)
    if (place && !add(place, 'code')) add(place, 'signature')
  }

  const files = wanted.flatMap(({ path }) => {
    const file = contents.get(path)
    if (!file) return []
    const places = placesOf(file, all.get(path), weights, task)
    // What the task names is there, whatever else fits.
    for (const place of places) {
      const name = place.symbol?.name.toLowerCase()
      if (name && task.names.has(name) && defined.get(name)! <= SAME_NAME_MAX) add(place, 'signature')
    }
    return [places]
  })
  // First the best place of each file, but so that enough stays for the code.
  const forCode = mix.code * left
  for (const [place] of files) if (place) add(place, 'signature', left - forCode)
  for (let i = 0; i < PLACES_MAX; i++) {
    for (const places of files) {
      const place = places[i]
      if (place && place.score >= PLACE_MIN * places[0]!.score) add(place, 'code')
    }
  }
  // What is left, because the rest of the code was too long.
  for (const [place] of files) if (place) add(place, 'signature')

  const order: ContextGroup[] = ['change', 'know', 'tests', 'decisions']
  chosen.sort(({ piece: a }, { piece: b }) => order.indexOf(a.group) - order.indexOf(b.group) || b.score - a.score)
  const missed = wanted.filter(({ path, score }) => score >= MISSED * best && !used.has(path)).map(({ path }) => path)
  const places = [...unread, ...missed]
  return {
    pieces: chosen.map(({ piece }) => piece),
    texts: chosen.map(({ text }) => text),
    tokens: budget - left,
    leftOut: { count: places.length, places: places.slice(0, 20) },
  }
}

/** The signature of a symbol, or the first line that says something. */
export function signatureOf({ file, symbol, startLine, endLine }: Place): string {
  if (symbol) return symbol.signature
  const lines = file.text.split('\n').slice(startLine - 1, endLine)
  return (lines.find((line) => line.trim() !== '') ?? '').trim().slice(0, SIGNATURE_MAX)
}

function symbolAt(file: FileContent, name: string): Place | null {
  const symbol = file.symbols.find((one) => nameOf(one) === name)
  return symbol ? { file, symbol, startLine: symbol.startLine, endLine: symbol.endLine, score: 1 } : null
}

/** How well some lines go with the words of the task. */
function scoreOf(text: string, name: string, weights: ReadonlyMap<string, number>): number {
  const [inText, inName] = [new Set(wordsOf(text)), new Set(wordsOf(name))]
  let score = 0
  for (const [word, weight] of weights) score += inName.has(word) ? weight : inText.has(word) ? weight / 3 : 0
  return score
}

/** The places of a file, best first: its symbols, or its pieces when it has none. */
export function placesOf(
  file: FileContent,
  ranked: RankedFile | undefined,
  weights: ReadonlyMap<string, number>,
  { names }: TaskWords,
): Place[] {
  const lines = file.text.split('\n')
  const textOf = ({ startLine, endLine }: { startLine: number; endLine: number }) =>
    lines.slice(startLine - 1, endLine).join('\n')
  // The symbols that a relation leads to.
  const reached = new Set(
    (ranked?.found ?? []).flatMap((found) => {
      if (found.by !== 'relation') return []
      return [found.forward ? found.edge.toSymbol : found.edge.fromSymbol]
    }),
  )
  const classes = new Set(file.symbols.flatMap(({ container }) => (container ? [container] : [])))
  const symbols = file.symbols.map((symbol): Place => {
    const isClass = symbol.container === null && classes.has(symbol.name)
    // A class has all that its methods have, so only what is said about itself counts.
    const text = isClass ? symbol.signature : textOf(symbol)
    let score = scoreOf(text, nameOf(symbol), weights)
    if (reached.has(nameOf(symbol))) score = score * 1.5 + 0.5
    if (names.has(symbol.name.toLowerCase())) score = score * 2 + 1
    return { file, symbol, startLine: symbol.startLine, endLine: symbol.endLine, score }
  })
  const places = symbols.some(({ score }) => score > 0)
    ? symbols
    : file.pieces.map((piece): Place => ({ file, symbol: null, ...piece, score: scoreOf(textOf(piece), '', weights) }))
  return places.sort((a, b) => b.score - a.score || a.startLine - b.startLine)
}

/** The piece of a long place that goes best with the task. */
function bestPart(file: FileContent, { startLine, endLine }: Place, weights: ReadonlyMap<string, number>) {
  const lines = file.text.split('\n')
  const parts = file.pieces
    .filter((piece) => piece.startLine <= endLine && piece.endLine >= startLine)
    .map((piece) => {
      const part = { startLine: Math.max(piece.startLine, startLine), endLine: Math.min(piece.endLine, endLine) }
      return { ...part, score: scoreOf(lines.slice(part.startLine - 1, part.endLine).join('\n'), '', weights) }
    })
  return parts.sort((a, b) => b.score - a.score || a.startLine - b.startLine)[0] ?? null
}

// The reasons.

const quote = (words: string[]) => words.map((word) => `"${word}"`).join(', ')

export function reasonsOf(ranked: RankedFile | undefined, place: Place, task: TaskWords, isPinned: boolean) {
  const found = ranked?.found ?? []
  const reasons: string[] = isPinned ? ['pinned for this story'] : []
  const lines = place.file.text.split('\n').slice(place.startLine - 1, place.endLine)
  const spelled = (words: string[]) => words.slice(0, 3).map((word) => task.spelled.get(word) ?? word)
  let certain = isPinned
  const say = (reason: string, sure = true) => {
    certain ||= sure
    if (!reasons.includes(reason)) reasons.push(reason)
  }
  for (const one of found) if (one.by === 'changed') say('changed in this work')
  for (const one of found) if (one.by === 'named') say(`the task names ${one.what}`)
  if (found.some(({ by }) => by === 'words')) {
    const inPlace = new Set(wordsOf(lines.join('\n')))
    const words = [...task.words.keys()].filter((word) => inPlace.has(word))
    if (words.length > 0) say(`matches ${quote(spelled(rarest(words, ranked!)))}`)
  }
  for (const one of found) if (one.by === 'meaning') say('is about something similar')
  // The strongest relations are those that the ranking put first; one of each kind is enough.
  const kinds = new Set<string>()
  for (const one of found) {
    if (one.by !== 'relation' || kinds.has(`${one.edge.kind}${one.forward}`)) continue
    kinds.add(`${one.edge.kind}${one.forward}`)
    say(relationText(one), one.edge.certainty === 'certain')
  }
  for (const one of found) if (one.by === 'path') say(`${quote(spelled(one.words))} in its path`)
  if (reasons.length === 0) say(`belongs to ${place.file.path.split('/').slice(0, -1).join('/') || 'the project'}`)
  return { reasons: reasons.slice(0, REASONS_MAX), certainty: certain ? ('certain' as const) : ('likely' as const) }
}

/** The words that say most, which the search put first. */
function rarest(words: string[], { found }: RankedFile): string[] {
  const order = found.flatMap((one) => (one.by === 'words' ? one.words : []))
  return order.length > 0 ? order.filter((word) => words.includes(word)) : words
}

const shortOf = (path: string) => path.split('/').slice(-2).join('/')
const placeName = (path: string, symbol: string) => (symbol ? `${symbol} in ${shortOf(path)}` : shortOf(path))

function relationText({ edge, forward }: Extract<Found, { by: 'relation' }>): string {
  const from = placeName(edge.fromPath, edge.fromSymbol)
  const to = placeName(edge.toPath, edge.toSymbol)
  const probably = edge.certainty === 'likely' ? 'probably ' : ''
  switch (edge.kind) {
    case 'imports':
      return forward ? `imported by ${shortOf(edge.fromPath)}` : `imports ${to}`
    case 'calls':
      return forward ? `${probably}called by ${from}` : `${probably}calls ${to}`
    case 'tests':
      return forward ? `${probably}tested by ${shortOf(edge.fromPath)}` : `${probably}tests ${shortOf(edge.toPath)}`
    case 'routes_to':
      return forward ? `${probably}answers ${edge.fromSymbol}` : `${probably}leads ${edge.fromSymbol} to ${to}`
    case 'uses_table':
      return forward ? `the table is used by ${from}` : `uses the table ${edge.toSymbol}`
    case 'changes_with':
      return `changed together with ${shortOf(forward ? edge.fromPath : edge.toPath)} in ${edge.times} commits`
  }
}
