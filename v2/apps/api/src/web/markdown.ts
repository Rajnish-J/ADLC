// Turns a web page into Markdown for a model: headings, paragraphs, lists, tables, links and code, without scripts, menus
// and footers. What is hidden on the page is left out too, because a person who checks the page would not see it.
import { Parser } from 'htmlparser2'

/** Nothing in them is part of what the page says. */
const DROPPED = new Set(
  'script style noscript template svg math canvas iframe object nav footer aside form button select dialog head'.split(
    ' ',
  ),
)
const BLOCKS = new Set(
  'p div section article main header ul ol dl dt dd table thead tbody blockquote figure figcaption details summary address h1 h2 h3 h4 h5 h6 pre hr'.split(
    ' ',
  ),
)

interface Open {
  /** Whether it and everything in it is left out. */
  dropped: boolean
  /** For a link: where it leads, and which part its text starts with. */
  link?: { href: string; from: number }
}

function isHidden({ hidden, style = '', 'aria-hidden': aria }: Record<string, string>): boolean {
  return hidden !== undefined || aria === 'true' || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(style)
}

/** The text as it grows. It knows how it ends, so that nobody has to read all of it again for every tag of a page. */
class Output {
  readonly parts: string[] = []
  private newLines = 2
  private endsWithSpace = true
  /** After a mark such as the one of a list, until something follows. */
  private isAtMark = false

  add(text: string): void {
    if (!text) return
    this.isAtMark = false
    this.parts.push(text)
    this.newLines = text.endsWith('\n\n') ? 2 : text.endsWith('\n') ? 1 : 0
    this.endsWithSpace = /\s/.test(text.at(-1)!)
  }

  /** What a line starts with. A block right after it stays on the same line. */
  mark(text: string): void {
    this.add(text)
    this.isAtMark = true
  }

  /** What the mark was for has ended, also when it was empty. */
  endMark(): void {
    this.isAtMark = false
  }

  /** Text outside of code, where more than one space means nothing. */
  flow(text: string): void {
    const line = text.replace(/\s+/g, ' ')
    this.add(this.endsWithSpace ? line.trimStart() : line)
  }

  /** Ends the line, and with 2 also leaves an empty one. */
  lines(count: 1 | 2): void {
    if (this.isAtMark) return
    const missing = count - this.newLines
    if (missing <= 0) return
    this.parts.push('\n'.repeat(missing))
    this.newLines = count
    this.endsWithSpace = true
  }
}

export interface PageText {
  title: string
  text: string
  /** Whether the page took too long, so that its end is missing. */
  isCut: boolean
}

/** A page can be made so that reading it takes very long. Nobody else is served meanwhile. */
const MAX_MS = 1_000
const CHUNK_CHARS = 16_384
const MAX_LIST_DEPTH = 8

/** `base` is the address of the page, for the links in it. */
export function toMarkdown(html: string, base: string): PageText {
  const open: Open[] = []
  const out = new Output()
  let title = ''
  let inTitle = false
  /** How many of each are open. */
  let pre = 0
  let lists = 0
  let items = 0
  let isInLink = false
  const block = (count: 1 | 2) => {
    if (pre === 0) out.lines(count)
  }

  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === 'title') inTitle = title === ''
      const entry: Open = { dropped: (open.at(-1)?.dropped ?? false) || DROPPED.has(name) || isHidden(attributes) }
      // Every one of them is closed, also those without an end tag.
      open.push(entry)
      if (entry.dropped) return
      if (BLOCKS.has(name)) block(/^(ul|ol)$/.test(name) && items > 0 ? 1 : 2)
      if (/^h[1-6]$/.test(name)) out.mark(`${'#'.repeat(Number(name[1]))} `)
      else if (name === 'br' || name === 'tr') block(1)
      else if (name === 'ul' || name === 'ol') lists++
      else if (name === 'li') {
        block(1)
        out.mark(`${'  '.repeat(Math.min(Math.max(0, lists - 1), MAX_LIST_DEPTH))}- `)
        items++
      } else if (name === 'td' || name === 'th') out.mark('| ')
      else if (name === 'img') out.add(attributes.alt?.trim() ? `[Image: ${attributes.alt.trim()}]` : '')
      else if (name === 'pre') {
        if (pre++ === 0) out.add('```\n')
      } else if (name === 'code' && pre === 0) out.add('`')
      else if (name === 'a' && !isInLink && attributes.href && !attributes.href.startsWith('#')) {
        const url = URL.canParse(attributes.href, base) ? new URL(attributes.href, base) : null
        if (!url || !/^https?:$/.test(url.protocol)) return
        entry.link = { href: url.href, from: out.parts.length }
        isInLink = true
      }
    },
    ontext(text) {
      if (inTitle) title += text
      else if (open.at(-1)?.dropped) return
      else if (pre > 0) out.add(text)
      else out.flow(text)
    },
    onclosetag(name) {
      if (name === 'title') inTitle = false
      const entry = open.pop()
      if (!entry || entry.dropped) return
      if (/^(li|t[dh]|h[1-6])$/.test(name)) out.endMark()
      if (name === 'pre') {
        if (--pre === 0) {
          out.lines(1)
          out.add('```')
        }
      } else if (name === 'code' && pre === 0) out.add('`')
      else if (name === 'ul' || name === 'ol') lists--
      else if (name === 'li') {
        items--
        block(1)
      } else if (name === 'td' || name === 'th') out.add(' ')
      else if (name === 'tr') block(1)
      else if (entry.link) {
        isInLink = false
        const { href, from } = entry.link
        const text = out.parts.splice(from).join('')
        // A link over several lines is a whole card. Its text is enough.
        const isPlain = text.trim() === '' || text.includes('\n') || text.trim() === href
        out.add(isPlain ? text : `[${text.trim()}](${href})${/\s$/.test(text.at(-1)!) ? ' ' : ''}`)
      }
      if (BLOCKS.has(name) && name !== 'hr') block(2)
    },
  })

  const start = performance.now()
  let at = 0
  while (at < html.length && performance.now() - start < MAX_MS) {
    parser.write(html.slice(at, at + CHUNK_CHARS))
    at += CHUNK_CHARS
  }
  const isCut = at < html.length
  // The end closes what is still open, which is as slow as the rest was.
  if (!isCut) parser.end()
  const lines = out.parts.join('').split('\n')
  return {
    title: title.replace(/\s+/g, ' ').trim(),
    text: lines
      .map((line) => line.trimEnd())
      .join('\n')
      .trim(),
    isCut,
  }
}

/** The text of a short piece of HTML, such as a search result with marked words. */
export const plainText = (html: string) => {
  let text = ''
  new Parser({ ontext: (part) => void (text += part) }, { decodeEntities: true }).end(html)
  return text.replace(/\s+/g, ' ').trim()
}
