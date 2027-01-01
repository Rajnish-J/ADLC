// The code of the open folder by its structure, as it is now: also what is not committed. The parser is the one that the
// platform builds its index with. What was read is kept until the file changes, so that only the first question waits.
import { setImmediate } from 'node:timers/promises'
import { ImportFinder, isConfigFile, languageOf, nameOf, readCode, type CodeFacts } from '@adlc/code'
import type { CodeProblem } from '@adlc/contracts'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { FILE_MAX_BYTES, readText, type Disk } from './changes.js'
import { isCode, symbolsInText } from './codeText.js'
import { listFiles } from './listing.js'
import type { Place } from './paths.js'
import { decode } from './text.js'

export interface CodeSymbolSeen {
  /** With its class, such as `Widget.render`. */
  name: string
  kind: string
  signature: string
  exported: boolean
  startLine: number
  endLine: number
}

export interface CodeFile {
  path: string
  /** Null for a language without a parser. */
  language: string | null
  problem: CodeProblem['problem'] | null
  /** Whether the parser read it. Otherwise the symbols are from a search in the text. */
  isParsed: boolean
  symbols: CodeSymbolSeen[]
  imports: CodeFacts['imports']
}

const KEPT_MAX = 20_000
/** So many files are read at the same time. */
const AT_ONCE = 16

/** The end of the last line starts no new one. */
export const linesIn = (text: string) => text.replace(/(\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/)

export class CodeReader {
  /** By path, with the size and the time of the file they belong to. */
  private readonly kept = new Map<string, { mark: string; file: CodeFile }>()

  constructor(
    readonly disk: Disk,
    /** The program, as the Git extension of VS Code found it. */
    readonly git: () => Promise<string | null>,
  ) {}

  get folder() {
    return this.disk.folder
  }

  all(signal: AbortSignal): Promise<string[]> {
    return listFiles(this.folder, this.git, signal)
  }

  /** One file that the model named. */
  async open(place: Place): Promise<{ file: CodeFile; lines: string[] }> {
    const { text } = await readText(this.disk, place)
    return { file: await this.read(place.path, text, null), lines: linesIn(text) }
  }

  /**
   * Goes through many files, and leaves out what is gone, too large or no text. `wanted` looks at the text before it is
   * parsed, which saves most of the work.
   */
  async *each(
    paths: readonly string[],
    signal: AbortSignal,
    wanted: (text: string, path: string) => boolean = () => true,
  ): AsyncGenerator<{ file: CodeFile; text: string }> {
    for (let from = 0; from < paths.length; from += AT_ONCE) {
      signal.throwIfAborted()
      const found = await Promise.all(paths.slice(from, from + AT_ONCE).map((path) => this.load(path)))
      for (const one of found) {
        if (!one || !wanted(one.text, one.path)) continue
        // VS Code has other work to do as well.
        await setImmediate()
        signal.throwIfAborted()
        yield { file: await this.read(one.path, one.text, one.mark), text: one.text }
      }
    }
  }

  /** The size of each file that is there, and the lines of those with text. */
  async measure(paths: readonly string[], signal: AbortSignal) {
    const sizes = new Map<string, number>()
    const lines = new Map<string, number>()
    for (let from = 0; from < paths.length; from += AT_ONCE) {
      signal.throwIfAborted()
      await Promise.all(
        paths.slice(from, from + AT_ONCE).map(async (path) => {
          const found = await lstat(join(this.folder.root, path)).catch(() => null)
          if (!found?.isFile()) return
          sizes.set(path, found.size)
          const text = (await this.load(path))?.text
          if (text !== undefined) lines.set(path, text === '' ? 0 : linesIn(text).length)
        }),
      )
    }
    return { sizes, lines }
  }

  /** What an import means, for the files that are there now. */
  async finder(paths: readonly string[]): Promise<ImportFinder> {
    const configs = await Promise.all(
      paths.filter(isConfigFile).map(async (path) => [path, (await this.load(path))?.text ?? ''] as const),
    )
    return new ImportFinder(new Set(paths), new Map(configs))
  }

  /** Only for a path from the list, which the guard let through. */
  private async load(path: string): Promise<{ path: string; text: string; mark: string | null } | null> {
    const full = join(this.folder.root, path)
    try {
      const unsaved = this.disk.editor.unsaved(full)
      const found = await lstat(full)
      if (!found.isFile() || found.size > FILE_MAX_BYTES) return null
      if (unsaved !== null) return { path, text: unsaved, mark: null }
      const text = decode(await readFile(full))?.text
      return text === undefined ? null : { path, text, mark: `${found.size} ${found.mtimeMs}` }
    } catch {
      // Gone, or not ours to read.
      return null
    }
  }

  private async read(path: string, text: string, mark: string | null): Promise<CodeFile> {
    const kept = this.kept.get(path)
    if (mark !== null && kept?.mark === mark) return kept.file
    const file = await readFileAsCode(path, text)
    if (mark !== null) {
      if (this.kept.size >= KEPT_MAX) this.kept.clear()
      this.kept.set(path, { mark, file })
    }
    return file
  }
}

async function readFileAsCode(path: string, text: string): Promise<CodeFile> {
  const language = languageOf(path)
  const read = language === null ? null : await readCode(path, text)
  if (read && read.problem !== 'too_large' && read.problem !== 'failed') {
    const symbols = read.symbols.map((symbol) => ({
      name: nameOf(symbol),
      kind: symbol.kind,
      signature: symbol.signature,
      exported: symbol.exported,
      startLine: symbol.startLine,
      endLine: symbol.endLine,
    }))
    const passedOn = read.facts.reexports.filter(({ from }) => from !== '')
    const imports = [...read.facts.imports, ...passedOn.map(({ from, name, as }) => ({ from, names: [{ name, as }] }))]
    return { path, language, problem: read.problem, isParsed: true, symbols, imports }
  }
  const symbols = symbolsInText(path, linesIn(text)).map((symbol) => ({ ...symbol, exported: false }))
  return { path, language, problem: read?.problem ?? null, isParsed: false, symbols, imports: [] }
}

/** Files with something to find in them. */
export const hasSymbols = (path: string) => languageOf(path) !== null || isCode(path)

/** What the model has to know about how a file was read. Null when there is nothing to say. */
export function caveatOf({ path, problem, isParsed }: CodeFile): string | null {
  if (problem === 'syntax_error')
    return `${path} has a syntax error. This is what can be read, and something can be missing.`
  if (isParsed) return null
  const why =
    problem === 'too_large'
      ? 'The file is too large for the parser'
      : problem === 'failed'
        ? 'The parser cannot read this file'
        : 'There is no parser for this language'
  return `${why}. This comes from a text search, so something can be missing or wrong.`
}
