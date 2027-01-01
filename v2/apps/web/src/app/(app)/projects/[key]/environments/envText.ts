// Reads pasted `.env` text, line by line, and says what cannot be used. Nothing is guessed: a line that is not clear is
// named and left out, and the person sees the result before it is saved.
import { VariableNameSchema, VariableValueSchema } from '@adlc/contracts'

export interface EnvEntry {
  name: string
  value: string
  line: number
}

export interface EnvText {
  /** Each name once, in the order of the text. */
  entries: EnvEntry[]
  /** Names that are there more than once. The last one counts, as in the programs that read such files. */
  repeated: { name: string; line: number }[]
  /** Lines that are left out, and why. Never with the text of the line, which can hold a secret. */
  problems: { line: number; message: string }[]
}

const START = /^[ \t]*(?:export[ \t]+)?([^=\s]+)[ \t]*=[ \t]*/
const COMMENT = /^[ \t]*(?:#.*)?$/

/** What stands for another character between double quotes. */
const unescaped = (text: string) => text.replace(/\\([nrt"\\$`])/g, (_all, one: string) => ESCAPES[one] ?? one)
const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t' }

/** Where a quoted value ends. -1 when it does not. Only between double quotes, a backslash keeps a quote. */
function endOf(text: string, quote: string): number {
  for (let at = 1; at < text.length; at++) {
    if (quote === '"' && text[at] === '\\') at++
    else if (text[at] === quote) return at
  }
  return -1
}

export function parseEnvText(text: string): EnvText {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)
  const found = new Map<string, EnvEntry>()
  const result: EnvText = { entries: [], repeated: [], problems: [] }
  const problem = (line: number, message: string) => void result.problems.push({ line, message })
  for (let at = 0; at < lines.length; at++) {
    const line = at + 1
    const source = lines[at]!
    if (COMMENT.test(source)) continue
    const start = START.exec(source)
    if (!start) {
      problem(line, 'There is no NAME=value.')
      continue
    }
    const name = start[1]!
    const rest = source.slice(start[0].length)
    const quote = /^["'`]/.exec(rest)?.[0]
    let value: string
    if (quote) {
      const open = [rest, ...lines.slice(at + 1)].join('\n')
      const end = endOf(open, quote)
      if (end < 0) {
        problem(line, 'The quote does not end.')
        continue
      }
      const inside = open.slice(1, end)
      // The lines of the value are read, whatever comes after it.
      at += inside.split('\n').length - 1
      if (!COMMENT.test(open.slice(end + 1).split('\n')[0]!)) {
        problem(line, 'Something comes after the closing quote.')
        continue
      }
      value = quote === '"' ? unescaped(inside) : inside
    } else {
      // A # inside a value belongs to it. Only after a space it starts a comment.
      value = rest.replace(/(^|[ \t])#.*$/, '').trim()
    }
    if (!VariableNameSchema.safeParse(name).success)
      problem(line, 'The name has other characters than letters, digits and "_".')
    else if (value === '') problem(line, `${name} has no value.`)
    else if (!VariableValueSchema.safeParse(value).success) problem(line, `The value of ${name} is too long.`)
    else {
      if (found.has(name)) result.repeated.push({ name, line })
      found.set(name, { name, value, line })
    }
  }
  return { ...result, entries: [...found.values()] }
}
