// The words of code and of a question, written the same way on both sides. `retryFailedPayments` holds the words retry,
// fail and payment, so "failed payment" finds it. Postgres neither splits such names nor should it drop words like `for`
// and `is`, so both happen here and Postgres only compares.

/** Longer ones are data, not words. */
const WORD_MAX = 80

/** The parts of a name: at an underscore, before a capital letter, and between letters and digits. */
export function partsOf(name: string): string[] {
  return (
    name
      .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
      .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
      .match(/\p{L}+|\p{N}+/gu) ?? []
  )
}

/**
 * The stem of an English word, roughly: payments and payment, failed and fail, caching and cache. It only has to give
 * the same for both, not a real word.
 */
export function stemOf(word: string): string {
  if (!/^[a-z]{4,}$/.test(word)) return word
  let stem = word
  if (/ies$/.test(stem) && stem.length > 4) stem = `${stem.slice(0, -3)}y`
  else if (/(ss|sh|ch|x|z)es$/.test(stem)) stem = stem.slice(0, -2)
  else if (/[^sui]s$/.test(stem)) stem = stem.slice(0, -1)
  const ending = /(ing|ed)$/.exec(stem)?.[0]
  if (ending && !/eed$/.test(stem)) {
    const rest = stem.slice(0, -ending.length)
    if (rest.length >= 3 && /[aeiouy]/.test(rest)) {
      stem = /([^aeiouylsz])\1$/.test(rest) ? rest.slice(0, -1) : /i$/.test(rest) ? `${rest.slice(0, -1)}y` : rest
    }
  }
  return stem.length > 3 && stem.endsWith('e') ? stem.slice(0, -1) : stem
}

/** Every word of a text: the names as they are, and the stems of their parts. In order, with doubles. */
export function wordsOf(text: string): string[] {
  const words: string[] = []
  for (const [name] of text.matchAll(/[\p{L}\p{N}_$]+/gu)) {
    if (name.length > WORD_MAX) continue
    const parts = partsOf(name)
    if (parts.length > 1) words.push(name.toLowerCase())
    for (const part of parts) {
      const word = stemOf(part.toLowerCase())
      if (word.length > 1) words.push(word)
    }
  }
  return words
}

/** What Postgres takes for one text. A piece is shorter, unless a file is one long line. */
const VECTOR_WORDS_MAX = 5_000
/** It keeps this many places of a word. */
const PLACES_MAX = 255

/** The words of a piece as a `tsvector`. The names of what it defines, in `names`, count more than the rest. */
export function vectorOf(text: string, names: readonly string[]): string {
  const places = new Map<string, string[]>()
  let place = 0
  const add = (words: string[], weight: 'A' | '') => {
    for (const word of words) {
      if (++place > VECTOR_WORDS_MAX) return
      const known = places.get(word)
      if (!known) places.set(word, [`${place}${weight}`])
      else if (known.length < PLACES_MAX) known.push(`${place}${weight}`)
    }
  }
  add(wordsOf(names.join(' ')), 'A')
  add(wordsOf(text), '')
  // The words have only letters, digits, _ and $, so there is nothing to escape.
  return [...places].map(([word, at]) => `'${word}':${at.join(',')}`).join(' ')
}
