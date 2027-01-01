// The text of files as the coding agent reads and changes it. What an edit does not touch stays as it was, byte by byte:
// the encoding, and the end of each line.

export interface Encoded {
  text: string
  encoding: Encoding
}

/** With the names that VS Code uses. */
export type Encoding = 'utf8' | 'utf8bom' | 'utf16le' | 'utf16be' | 'windows1252'

const swapped = (bytes: Uint8Array) => Buffer.from(bytes).swap16()

/** Null when it is no text. */
export function decode(bytes: Uint8Array): Encoded | null {
  const buffer = Buffer.from(bytes)
  const [first, second, third] = buffer
  if (first === 0xef && second === 0xbb && third === 0xbf) {
    const text = utf8(buffer.subarray(3))
    return text === null ? null : { text, encoding: 'utf8bom' }
  }
  if (buffer.length % 2 === 0 && first === 0xff && second === 0xfe) {
    return { text: buffer.subarray(2).toString('utf16le'), encoding: 'utf16le' }
  }
  if (buffer.length % 2 === 0 && first === 0xfe && second === 0xff) {
    return { text: swapped(buffer.subarray(2)).toString('utf16le'), encoding: 'utf16be' }
  }
  if (buffer.includes(0)) return null
  const text = utf8(buffer)
  if (text !== null) return { text, encoding: 'utf8' }
  // An old file of one byte for each character. The five bytes without a character keep their number.
  const old = buffer.toString('latin1')
  // eslint-disable-next-line no-control-regex
  if (/[\x01-\x08\x0e-\x1f]/.test(old)) return null
  return {
    text: old.replace(/[\x80-\x9f]/g, (byte) => CP1252[byte.charCodeAt(0) - 0x80] ?? byte),
    encoding: 'windows1252',
  }
}

/** What the bytes from 0x80 to 0x9f stand for. */
const CP1252 = [
  ...'\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178',
]

function utf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

/** Null when the encoding has no place for a character of the text. */
export function encode({ text, encoding }: Encoded): Uint8Array | null {
  if (encoding === 'utf8') return Buffer.from(text, 'utf8')
  if (encoding === 'utf8bom') return Buffer.from(`\ufeff${text}`, 'utf8')
  if (encoding === 'utf16le') return Buffer.from(`\ufeff${text}`, 'utf16le')
  if (encoding === 'utf16be') return swapped(Buffer.from(`\ufeff${text}`, 'utf16le'))
  const bytes = Buffer.alloc(text.length)
  for (let at = 0; at < text.length; at++) {
    const known = CP1252.indexOf(text[at]!)
    const code = known === -1 ? text.charCodeAt(at) : known + 0x80
    if (code > 0xff) return null
    bytes[at] = code
  }
  return bytes
}

export interface Line {
  text: string
  /** Empty for a last line without an end. */
  end: '' | '\n' | '\r\n'
}

export function linesOf(text: string): Line[] {
  const lines: Line[] = []
  for (const [whole, line = '', end = ''] of text.matchAll(/([^\n]*?)(\r\n|\n|$)/g)) {
    if (whole !== '') lines.push({ text: line, end: end as Line['end'] })
  }
  return lines
}

/** How most lines of a text end. New lines get the same. */
export function lineEndOf(text: string): '\n' | '\r\n' {
  const windows = text.match(/\r\n/g)?.length ?? 0
  const all = text.match(/\n/g)?.length ?? 0
  return windows * 2 > all ? '\r\n' : '\n'
}

/** Whether the lines end in different ways. An editor would make them all the same. */
export const isMixed = (text: string) => /\r\n/.test(text) && /(^|[^\r])\n/.test(text)

const withEnds = (text: string, end: string) => text.replaceAll('\r\n', '\n').replaceAll('\n', end)
/** A text with the line ends that a file has, or as it is for a new file. */
export const fitted = (text: string, before: string | null) => (before ? withEnds(text, lineEndOf(before)) : text)

/** Where a text stands, with the line ends of either kind. */
export function placesOf(text: string, wanted: string): { at: number; length: number; line: number }[] {
  const escaped = wanted.replaceAll('\r\n', '\n').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const found: { at: number; length: number; line: number }[] = []
  let line = 1
  let counted = 0
  for (const match of text.matchAll(new RegExp(escaped.replaceAll('\n', '\\r?\\n'), 'g'))) {
    for (; counted < match.index; counted++) if (text[counted] === '\n') line++
    found.push({ at: match.index, length: match[0].length, line })
  }
  return found
}

export interface Edit {
  old_string: string
  new_string: string
  replace_all?: boolean | undefined
}

/** The text after an edit, or why it does not fit. */
export function edited(
  text: string,
  { old_string, new_string, replace_all }: Edit,
): { text: string } | { problem: string } {
  if (old_string === new_string) return { problem: 'old_string and new_string are the same' }
  const places = placesOf(text, old_string)
  if (places.length === 0) return { problem: 'old_string was not found. Read the file again and copy the text exactly' }
  if (places.length > 1 && !replace_all) {
    const lines = places.slice(0, 10).map(({ line }) => line)
    const more = places.length > lines.length ? ' and others' : ''
    return {
      problem: `old_string is in ${places.length} places (lines ${lines.join(', ')}${more}). Add text around it, or set replace_all`,
    }
  }
  const replacement = withEnds(new_string, lineEndOf(text))
  let out = ''
  let from = 0
  for (const { at, length } of places) {
    out += text.slice(from, at) + replacement
    from = at + length
  }
  return { text: out + text.slice(from) }
}
