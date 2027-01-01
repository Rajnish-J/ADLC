import { describe, expect, it } from 'vitest'
import { parsePatch, patched } from './patch.js'

const TEN = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n') + '\n'
const apply = (text: string, hunks: string) => {
  const [file] = parsePatch(`--- a/f.txt\n+++ b/f.txt\n${hunks}`)
  return patched(text, file!, 'f.txt')
}

it('reads the files, with and without a folder in front', () => {
  const files = parsePatch(
    [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1..2 100644',
      '--- a/src/a.ts\t2026-12-01',
      '+++ b/src/a.ts',
      '@@ -1 +1 @@',
      '-a',
      '+b',
      '--- /dev/null',
      '+++ new.ts',
      '@@ -0,0 +1 @@',
      '+n',
      '--- a/old.ts',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-o',
    ].join('\n'),
  )
  expect(files.map(({ from, to }) => [from, to])).toEqual([
    ['src/a.ts', 'src/a.ts'],
    [null, 'new.ts'],
    ['old.ts', null],
  ])
})

describe('a patch that fits', () => {
  it('changes several places, when the earlier ones move the later ones', () => {
    const text = apply(TEN, '@@ -1,2 +1,3 @@\n line 1\n+new\n line 2\n@@ -9,2 +10,1 @@\n-line 9\n line 10\n')
    expect(text).toBe(TEN.replace('line 1\n', 'line 1\nnew\n').replace('line 9\n', ''))
  })

  it('may have wrong numbers', () => {
    expect(apply(TEN, '@@ -1,1 +1,1 @@\n-line 7\n+seven\n')).toBe(TEN.replace('line 7', 'seven'))
  })

  it('takes the nearest of several places', () => {
    const text = 'a\nx\nb\nc\nd\nx\n'
    expect(apply(text, '@@ -5,1 +5,1 @@\n-x\n+y\n')).toBe('a\nx\nb\nc\nd\ny\n')
  })

  it('adds lines after the one that its header names', () => {
    expect(apply('a\nb\n', '@@ -1,0 +2,1 @@\n+new\n')).toBe('a\nnew\nb\n')
  })

  it('keeps the end of each line', () => {
    expect(apply('a\r\nb\r\nc\r\n', '@@ -1,3 +1,3 @@\n a\n-b\n+x\n c\n')).toBe('a\r\nx\r\nc\r\n')
    expect(apply('a\r\nb\nc\r\n', '@@ -3,1 +3,1 @@\n-c\n+x\n')).toBe('a\r\nb\nx\r\n')
  })

  it('keeps how the file ends, unless it says otherwise', () => {
    expect(apply('a\nb', '@@ -2,1 +2,2 @@\n-b\n+b\n+c\n')).toBe('a\nb\nc')
    expect(apply('a\nb', '@@ -2,1 +2,1 @@\n-b\n\\ No newline at end of file\n+c\n')).toBe('a\nc\n')
    expect(apply('a\nb\n', '@@ -2,1 +2,1 @@\n-b\n+c\n\\ No newline at end of file\n')).toBe('a\nc')
  })

  it('can delete a line that starts with two dashes', () => {
    expect(apply('a\n-- note\nb\n', '@@ -1,3 +1,2 @@\n a\n--- note\n b\n')).toBe('a\nb\n')
  })

  it('may leave out the space of an empty line, and end with empty lines', () => {
    expect(apply('a\n\nb\n', '@@ -1,3 +1,3 @@\n a\n\n-b\n+c\n\n\n')).toBe('a\n\nc\n')
  })
})

describe('a patch that does not fit', () => {
  it.each([
    [
      'says what it expected and what is there',
      TEN,
      '@@ -3,1 +3,1 @@\n-line three\n+x\n',
      /Hunk 1 of f\.txt.*line 3.*"line three".*"line 3"/,
    ],
    ['names the later hunk', TEN, '@@ -1 +1 @@\n-line 1\n+x\n@@ -5 +5 @@\n-nope\n+x\n', /Hunk 2 of f\.txt/],
    ['is past the end', 'a\n', '@@ -9 +9 @@\n-z\n+x\n', /no such line/],
    ['fits in two places that are as near', 'x\nb\nx\n', '@@ -2 +2 @@\n-x\n+y\n', /fits in 2 places \(lines 1, 3\)/],
  ])('%s', (_what, text, hunks, message) => {
    expect(() => apply(text, hunks)).toThrow(message)
    expect(() => apply(text, hunks)).toThrow('Nothing was changed')
  })

  it.each([
    ['no hunk', 'hello'],
    ['a hunk without a file', '@@ -1 +1 @@\n-a\n+b'],
    ['a header that is none', '--- a/f\n+++ b/f\n@@ somewhere @@\n-a\n+b'],
  ])('is refused before any file is read: %s', (_what, patch) => {
    expect(() => parsePatch(patch)).toThrow('Nothing was changed')
  })
})
