// Unified diffs as models write them: the line numbers can be off, the text around a change cannot.
import { ToolError } from './tool.js'
import { lineEndOf, linesOf, type Line } from './text.js'

interface PatchLine {
  kind: ' ' | '+' | '-'
  text: string
  /** The patch says that the file ends here without a new line. */
  isLast?: true
}
interface Hunk {
  /** The first line of the old file, from 1. */
  start: number
  /** Whether it only adds. It then comes after the line `start`. */
  onlyAdds: boolean
  lines: PatchLine[]
}
export interface FilePatch {
  /** Null for a file that the patch makes. */
  from: string | null
  /** Null for a file that the patch deletes. */
  to: string | null
  hunks: Hunk[]
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/
/** How far from its number a hunk may be when it would fit in several places. */
const DRIFT = 20

function nameIn(line: string): string | null {
  const name = line
    .slice(4)
    .split('\t')[0]!
    .trim()
    .replace(/^"(.*)"$/, '$1')
  return name === '/dev/null' ? null : name.replace(/^[ab]\//, '')
}

/** Reads the patch. It does not look at any file. */
export function parsePatch(patch: string): FilePatch[] {
  const lines = patch.replaceAll('\r\n', '\n').split('\n')
  const files: FilePatch[] = []
  // A line that deletes `-- text` also starts with three dashes.
  const isHeader = (at: number) => /^--- /.test(lines[at] ?? '') && /^\+\+\+ /.test(lines[at + 1] ?? '')
  for (let at = 0; at < lines.length;) {
    const line = lines[at]!
    if (isHeader(at)) {
      files.push({ from: nameIn(line), to: nameIn(lines[at + 1]!), hunks: [] })
      at += 2
      continue
    }
    if (!line.startsWith('@@')) {
      at++
      continue
    }
    const header = HUNK.exec(line)
    if (!header) {
      throw new ToolError(`Line ${at + 1} of the patch is no valid hunk header: ${line}. Nothing was changed.`)
    }
    const file = files.at(-1)
    if (!file) {
      throw new ToolError(
        `The hunk at line ${at + 1} of the patch has no --- and +++ lines before it. Nothing was changed.`,
      )
    }
    const hunk: Hunk = { start: Number(header[1]), onlyAdds: header[2] === '0', lines: [] }
    for (at++; at < lines.length && !isHeader(at); at++) {
      const body = lines[at]!
      if (body.startsWith('\\')) {
        const last = hunk.lines.at(-1)
        if (last) last.isLast = true
      } else if (/^[ +-]/.test(body)) hunk.lines.push({ kind: body[0] as PatchLine['kind'], text: body.slice(1) })
      // Models leave out the space of an empty line.
      else if (body === '') hunk.lines.push({ kind: ' ', text: '' })
      else break
    }
    // Empty lines after the hunk are not part of it. Its header says how many there are.
    const oldCount = Number(header[2] ?? 1)
    const isTooLong = () => hunk.lines.filter(({ kind }) => kind !== '+').length > oldCount
    while (isTooLong() && hunk.lines.at(-1)?.kind === ' ' && hunk.lines.at(-1)?.text === '') hunk.lines.pop()
    file.hunks.push(hunk)
  }
  if (!files.some(({ hunks }) => hunks.length > 0)) {
    throw new ToolError(
      'There is no hunk in the patch. It needs "--- a/path", "+++ b/path" and at least one "@@ -old,count +new,count @@". Nothing was changed.',
    )
  }
  return files
}

/** The text with all hunks applied. Throws when one does not fit, and says which and why. */
export function patched(text: string, { hunks }: FilePatch, path: string): string {
  const end = lineEndOf(text)
  const lines = linesOf(text)
  const endsOpen = lines.at(-1)?.end === ''
  let drift = 0
  let marked = false
  for (const [index, hunk] of hunks.entries()) {
    const name = `Hunk ${index + 1} of ${path}`
    const old = hunk.lines.filter(({ kind }) => kind !== '+')
    const at = placeFor(lines, old, hunk, drift, name)
    marked ||= hunk.lines.some(({ isLast }) => isLast)
    const next: Line[] = []
    let from = at
    for (const { kind, text: added, isLast } of hunk.lines) {
      if (kind === '+') next.push({ text: added, end: isLast ? '' : end })
      // What stays is taken from the file, so that its line end stays too.
      else if (kind === ' ') next.push(lines[from++]!)
      else from++
    }
    lines.splice(at, old.length, ...next)
    drift += next.length - old.length
  }
  // Only the last line can be without an end. When the patch does not say, the file ends as it did before.
  const last = lines.at(-1)
  lines.forEach((line, at) => {
    if (line.end === '' && line !== last) lines[at] = { ...line, end }
  })
  if (last && !marked && endsOpen) lines[lines.length - 1] = { ...last, end: '' }
  return lines.map((line) => line.text + line.end).join('')
}

function placeFor(lines: readonly Line[], old: readonly PatchLine[], hunk: Hunk, drift: number, name: string): number {
  const stated = hunk.start + drift - (hunk.onlyAdds ? 0 : 1)
  if (old.length === 0) return Math.max(0, Math.min(stated, lines.length))
  const fits = (at: number) => at >= 0 && old.every(({ text }, offset) => lines[at + offset]?.text === text)
  if (fits(stated)) return stated
  const places = lines.flatMap((_line, at) => (fits(at) ? [at] : []))
  if (places.length === 1) return places[0]!
  if (places.length === 0) {
    const wrong = old.findIndex(({ text }, offset) => lines[stated + offset]?.text !== text)
    const found = lines[stated + wrong]
    throw new ToolError(
      `${name} does not fit. At line ${stated + wrong + 1} it expects ${JSON.stringify(old[wrong]!.text)}, and the file has ${
        found ? JSON.stringify(found.text) : 'no such line'
      }. Nothing was changed. Read the file again and write the patch for what it is now.`,
    )
  }
  const [near, second] = [...places].sort((a, b) => Math.abs(a - stated) - Math.abs(b - stated))
  const distance = Math.abs(near! - stated)
  if (distance <= DRIFT && distance < Math.abs(second! - stated)) return near!
  throw new ToolError(
    `${name} fits in ${places.length} places (lines ${places
      .slice(0, 10)
      .map((at) => at + 1)
      .join(', ')}). Nothing was changed. Add more lines around the change.`,
  )
}
