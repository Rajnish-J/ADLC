// What a task says about the code: its words, and the names and paths in it.
import { partsOf, stemOf, wordsOf } from './words.js'

export interface TaskWords {
  /** Stems, as they are in the index, with how much each matters: more when it is in the first line, or there often. */
  words: Map<string, number>
  /** How each word was written, for people. */
  spelled: Map<string, string>
  /** Names that can only be code, such as `retryPayment` or `order_items`, in lower case and without their class. */
  names: Set<string>
  /** Paths, or ends of paths, such as `payments/service.ts`. */
  paths: Set<string>
}

/** Words that say nothing about the code. Rare words are found by counting, so only the usual ones are here. */
const STOP = new Set(
  wordsOf(
    `a able about after again all also am an and any are as at be been before being but by can cannot could did do does
    doing done down during each either else etc every few for from further get gets give given goes had has have having
    he her here hers him his how however i if in instead into is it its itself just let like made make makes many may me
    might more most much must my need needs neither no nor not now of off on once one only onto or other our out over
    own per please rather same shall she should so some such than that the their them then there these they this those
    though through to too under until up upon us use used uses using very via want wants was way we well were what when
    where whether which while who whole whose why will with within without would yes yet you your`,
  ),
)

const FIRST_LINE = 2

/** The part of what was written that became this word. */
const spellingOf = (word: string, written: string) =>
  partsOf(written)
    .find((part) => stemOf(part.toLowerCase()) === word)
    ?.toLowerCase() ?? written

export function understand(task: string): TaskWords {
  const text = task.trim()
  const end = text.indexOf('\n')
  const words = new Map<string, number>()
  const spelled = new Map<string, string>()
  const add = (part: string, weight: number) => {
    for (const [written] of part.matchAll(/[\p{L}\p{N}_$]+/gu)) {
      for (const word of wordsOf(written)) {
        if (STOP.has(word) || /^\d+$/.test(word)) continue
        words.set(word, (words.get(word) ?? 0) + weight)
        if (!spelled.has(word)) spelled.set(word, spellingOf(word, written))
      }
    }
  }
  add(end < 0 ? text : text.slice(0, end), FIRST_LINE)
  if (end >= 0) add(text.slice(end), 1)
  // The tenth time says little more than the third.
  for (const [word, times] of words) words.set(word, 1 + Math.log(times))

  const names = new Set<string>()
  // In backticks, called like a function, or written like no word of a language is.
  for (const [, quoted] of text.matchAll(/`([^`\n]{2,200})`/g)) {
    const name = /^[\w$.#]*?([A-Za-z_$][\w$]*)(?:\(.*\))?$/.exec(quoted!)?.[1]
    if (name) names.add(name.toLowerCase())
  }
  for (const [name] of text.matchAll(/[A-Za-z_$][\w$]*(?=\()|[A-Za-z$]*[a-z\d][A-Z][\w$]*|[A-Za-z]\w*_\w+/g)) {
    names.add(name.toLowerCase())
  }
  const paths = new Set(
    [...text.matchAll(/(?:[\w@()[\].-]+\/)*[\w@()[\].-]+\.[a-z]{1,5}\b/gi)].map(([path]) => path.replace(/^\.\//, '')),
  )
  return { words, spelled, names, paths }
}
