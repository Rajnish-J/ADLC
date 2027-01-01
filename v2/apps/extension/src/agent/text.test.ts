import { describe, expect, it } from 'vitest'
import { decode, edited, encode, fitted, lineEndOf, linesOf } from './text.js'

describe('the encoding of a file', () => {
  it.each([
    ['utf8', Buffer.from('Gr\u00fc\u00dfe \u{1f600}')],
    ['utf8bom', Buffer.from('\ufeffGr\u00fc\u00dfe')],
    ['utf16le', Buffer.from('\ufeffGr\u00fc\u00dfe', 'utf16le')],
    ['utf16be', Buffer.from('\ufeffGr\u00fc\u00dfe', 'utf16le').swap16()],
    ['windows1252', Buffer.from([0x47, 0x72, 0xfc, 0xdf, 0x65, 0x20, 0x80, 0x93, 0x81])],
  ])('is known and kept: %s', (encoding, bytes) => {
    const found = decode(bytes)!
    expect(found.encoding).toBe(encoding)
    expect(found.text).toMatch(/^Gr\u00fc\u00dfe/)
    expect(Buffer.compare(encode(found)!, bytes)).toBe(0)
  })

  it('is not guessed for what is no text', () => {
    expect(decode(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]))).toBeNull()
    expect(decode(Buffer.from([0xff, 0x01, 0x02]))).toBeNull()
  })

  it('refuses a character that an old file has no place for', () => {
    expect(encode({ text: '\u20ac', encoding: 'windows1252' })).toEqual(Buffer.from([0x80]))
    expect(encode({ text: '\u4e2d', encoding: 'windows1252' })).toBeNull()
  })
})

describe('line ends', () => {
  it('are the ones that most lines have', () => {
    expect(lineEndOf('a\r\nb\r\nc\n')).toBe('\r\n')
    expect(lineEndOf('a\nb\n')).toBe('\n')
    expect(lineEndOf('a')).toBe('\n')
    expect(fitted('a\nb\n', 'x\r\n')).toBe('a\r\nb\r\n')
    expect(fitted('a\r\nb', null)).toBe('a\r\nb')
  })

  it('are kept with each line', () => {
    const text = 'a\r\n\nb'
    expect(linesOf(text)).toEqual([
      { text: 'a', end: '\r\n' },
      { text: '', end: '\n' },
      { text: 'b', end: '' },
    ])
    expect(linesOf('')).toEqual([])
    expect(linesOf('a\n')).toHaveLength(1)
  })
})

describe('an edit', () => {
  const edit = (text: string, old_string: string, new_string: string, replace_all = false) =>
    edited(text, { old_string, new_string, replace_all })

  it('finds its text whatever the line ends are, and leaves the rest alone', () => {
    expect(edit('a\r\nb\r\nc\n', 'a\nb', 'x\ny')).toEqual({ text: 'x\r\ny\r\nc\n' })
    expect(edit('a\nb\n', 'a\r\nb', 'x')).toEqual({ text: 'x\n' })
  })

  it('takes every character as it is', () => {
    expect(edit('if (a.b) {$1}', '(a.b) {$1}', '($& $1)')).toEqual({ text: 'if ($& $1)' })
  })

  it('is refused when its text is in several places, with their number', () => {
    expect(edit('a\nb\na\na', 'a', 'x')).toEqual({ problem: expect.stringContaining('3 places (lines 1, 3, 4)') })
    expect(edit('a\nb\na', 'a', 'x', true)).toEqual({ text: 'x\nb\nx' })
  })

  it('is refused when it finds nothing or changes nothing', () => {
    expect(edit('a', 'b', 'x')).toEqual({ problem: expect.stringContaining('not found') })
    expect(edit('a', 'a', 'a')).toEqual({ problem: expect.stringContaining('the same') })
  })
})
