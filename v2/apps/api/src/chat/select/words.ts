// Finds the tools that a message is about by the words in their names and descriptions, without a model. It answers only
// when that is clear. Everything else is left to a cheap model (select.ts).

/** A tool as the selection sees it. */
export interface Choice {
  name: string
  label: string
  description: string
  /** The MCP server behind it. */
  server?: { id: string; name: string; tool: string } | undefined
}

/** Words that people use for the same thing. */
const SAME: Record<string, string> = { repo: 'repository', pr: 'pull', bug: 'issue', ticket: 'issue', doc: 'document' }

/** They say nothing about which tool is meant. */
const STOP = new Set(
  `a about after all also am an and any anything are as at be been before but by can could did do does each every find for
  from get give had has have hello hi how i if in into is it its just know let like list look make me mcp my need new not
  now of off on one or our out please see server should show some tell than that the their them then there these they
  this those to tool up us use using want was we were what when where which who why will with without would you your`
    .split(/\s+/)
    .map(stem),
)
/** A message of nothing but these needs no tool. */
const SMALL_TALK = new Set(
  'hello hi hey thanks thank you so much great good nice cool perfect awesome bye morning afternoon evening day cheers very a lot how are well done that was this is it'.split(
    ' ',
  ),
)
/** Makes the forms of a word the same. It is rough on purpose: both sides go through it. */
function stem(word: string): string {
  const one = word
    .replace(/ies$/, 'y')
    .replace(/(s|x|ch|sh)es$/, '$1')
    .replace(/([^su])s$/, '$1')
  const base = one.length > 5 ? one.replace(/(ing|ed)$/, '') : one
  return (SAME[base] ?? base).replace(/(.{4,})e$/, '$1')
}

/** The words of a text in any script, with `getFile` and `get_file` in parts. */
const split = (text: string) =>
  text
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
const wordsOf = (text: string) =>
  new Set(
    split(text)
      .map(stem)
      .filter((word) => word.length > 1 && !STOP.has(word)),
  )

const MAX_SHORT_CHARS = 180

/** The first sentence of a description. The rest is for the model that calls the tool. */
export function shortText(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  const first = /^.*?[.!?](?=\s|$)/.exec(line)?.[0] ?? line
  return first.length > MAX_SHORT_CHARS ? `${first.slice(0, MAX_SHORT_CHARS - 3)}...` : first
}

export interface Match<T> {
  tool: T
  score: number
  /** How many different words of the message it has. */
  hits: number
  /** How many of them are in its own name. */
  inName: number
}

/** The tools that share a word with the message, the best first. A word that few tools have counts for more. */
export function rank<T extends Choice>(message: string, tools: readonly T[]): { words: number; matches: Match<T>[] } {
  const wanted = wordsOf(message)
  const entries = tools.map((tool) => ({
    tool,
    name: wordsOf(`${tool.server?.tool ?? tool.name} ${tool.server ? '' : tool.label}`),
    server: wordsOf(tool.server?.name ?? ''),
    text: wordsOf(shortText(tool.description)),
  }))
  const has = ({ name, server, text }: (typeof entries)[number], word: string) =>
    name.has(word) || server.has(word) || text.has(word)
  const rarity = new Map(
    [...wanted].map((word) => {
      const many = entries.filter((entry) => has(entry, word)).length
      return [word, Math.log(1 + entries.length / Math.max(1, many))]
    }),
  )
  const matches = entries.flatMap((entry): Match<T>[] => {
    const hits = [...wanted].filter((word) => has(entry, word))
    if (hits.length === 0) return []
    const weight = (word: string) => (entry.name.has(word) ? 3 : entry.server.has(word) ? 2 : 1)
    const score = hits.reduce((sum, word) => sum + weight(word) * rarity.get(word)!, 0)
    // Of two tools with the same words, the one whose name says nothing else is meant.
    const rest = [...entry.name].filter((word) => !wanted.has(word)).length
    return [{ tool: entry.tool, score: score - rest * 0.1, hits: hits.length, inName: count(hits, entry.name) }]
  })
  return { words: wanted.size, matches: matches.sort((a, b) => b.score - a.score) }
}

const count = (words: string[], inSet: ReadonlySet<string>) => words.filter((word) => inSet.has(word)).length

/** Of a longer message, the words alone do not say enough. */
const MAX_WORDS = 10
/** The tools that come close to the best one are taken too. */
const CLOSE = 0.4

/** The tools that the message is clearly about, the best first. Null when that is not clear. */
export function pickByWords<T extends Choice>(message: string, tools: readonly T[]): T[] | null {
  const all = split(message)
  if (all.length > 0 && all.every((word) => SMALL_TALK.has(word))) return []
  const { words, matches } = rank(message, tools)
  const best = matches[0]
  if (!best || words > MAX_WORDS) return null
  if (best.hits < 2 || best.inName < 1 || best.hits / words < 0.5) return null
  return matches.filter(({ score }) => score >= best.score * CLOSE).map(({ tool }) => tool)
}

/** The server that a message names and that has a tool for it. For a chat with so few tools that nothing is selected. */
export function serverFor<T extends Choice>(message: string, own: readonly Choice[], others: readonly T[]): T | null {
  const words = wordsOf(message)
  const named = others.filter(({ server }) => {
    const name = [...wordsOf(server?.name ?? '')]
    return name.length > 0 && name.every((word) => words.has(word))
  })
  if (named.length === 0) return null
  const { matches } = rank<Choice>(message, [...own, ...named])
  const best = matches[0]
  return best && best.inName > 0 ? (named.find((tool) => tool === best.tool) ?? null) : null
}
