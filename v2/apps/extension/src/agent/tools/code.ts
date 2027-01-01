// The tools of the coding agent that look up code by its structure. They only read.
import type { ImportFinder } from '@adlc/code'
import { z } from 'zod'
import { FILE_MAX_BYTES } from '../changes.js'
import { caveatOf, hasSymbols, linesIn, type CodeFile, type CodeReader, type CodeSymbolSeen } from '../code.js'
import { importsInText, shortened } from '../codeText.js'
import type { Place } from '../paths.js'
import { searchText } from '../search.js'
import { defineTool, ToolError, type AgentTool } from '../tool.js'
import { filesIn } from './search.js'

const OUTLINE_MAX = 400
const FOUND_MAX = 100
const REFERENCES_DEFAULT = 100
const REFERENCES_MAX = 500
/** A longer symbol comes in parts, with read_file. */
const SYMBOL_MAX_CHARS = 40_000
const SIGNATURE_MAX = 160

const path = z.string().min(1).max(1_000).describe('From the open folder, such as src/app.ts.')
const where = path.optional().describe('Look only in this file or folder.')
const symbol = z
  .string()
  .trim()
  .regex(/^[\p{L}\p{N}_$.#?!-]+$/u, 'Give a name, and nothing else.')
  .max(200)

const placeOf = (given: string) => (given ? ` in ${given}` : '')
const notesOf = (notes: Iterable<string>) => {
  const all = [...new Set(notes)]
  return all.length > 0 ? ['', `(${all.join(' ')})`] : []
}
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const lastPart = (name: string) => name.slice(name.lastIndexOf('.') + 1)
const line = ({ kind, name, signature, exported }: CodeSymbolSeen) =>
  `${exported ? 'exported ' : ''}${kind} ${name}: ${shortened(signature, SIGNATURE_MAX)}`
const span = (from: number, to: number) => (from === to ? `${from}` : `${from}-${to}`)
const isNamed = ({ name }: CodeSymbolSeen, wanted: string) =>
  name === wanted || (!wanted.includes('.') && lastPart(name) === wanted)

/** What to say about files that a search could only read in part. */
const brokenOf = (paths: readonly string[]) =>
  paths.length === 0
    ? []
    : [
        `The parser found a syntax error in ${paths.slice(0, 5).join(', ')}${paths.length > 5 ? ` and ${paths.length - 5} more` : ''}, so something can be missing there.`,
      ]

const TEXT_ONLY = 'For files in languages without a parser here, this comes from a text search and can be wrong.'

const codeOutline = (reader: CodeReader) =>
  defineTool({
    name: 'code_outline',
    description:
      'Lists what a file declares, such as functions, classes, methods and tables, with the lines. Use it before you read a long file. Knows TypeScript, JavaScript, Python and the tables of SQL. Others are searched as text.',
    input: z.strictObject({ path }),
    changes: false,
    async prepare({ path }) {
      const place = await reader.folder.locate(path)
      return {
        label: `Outline of ${place.path}`,
        async run() {
          const { file, lines } = await reader.open(place)
          const { symbols, language } = file
          const shown = symbols.slice(0, OUTLINE_MAX)
          const caveat = caveatOf(file)
          const more = symbols.length - shown.length
          return [
            `${file.path} (${language ? `${language}, ` : ''}${lines.length} lines)`,
            ...shown.map((one) => `${span(one.startLine, one.endLine)} ${line(one)}`),
            ...(symbols.length === 0 ? ['Nothing is declared here.'] : []),
            ...notesOf([...(more > 0 ? [`${more} more are not shown.`] : []), ...(caveat ? [caveat] : [])]),
          ].join('\n')
        },
      }
    },
  })

const readSymbol = (reader: CodeReader) =>
  defineTool({
    name: 'read_symbol',
    description:
      'Reads one function, class, method, type or table of a file, with the comment above it. Lines come as in read_file. Name a method with its class, such as Widget.render.',
    input: z.strictObject({ path, symbol }),
    changes: false,
    async prepare({ path, symbol }) {
      const place = await reader.folder.locate(path)
      return {
        label: `Read ${symbol} in ${place.path}`,
        async run() {
          const { file, lines } = await reader.open(place)
          const found = file.symbols.filter((one) => isNamed(one, symbol))
          // The same name on its own comes before one in a class.
          const exact = found.filter(({ name }) => name === symbol)
          const wanted = exact.length > 0 ? exact : found
          if (wanted.length === 0) throw new ToolError(notThere(file, symbol))
          const caveat = caveatOf(file)
          const parts: string[] = []
          let room = SYMBOL_MAX_CHARS
          for (const one of wanted) {
            const from = commentAbove(lines, one.startLine)
            parts.push(`${file.path}:${span(from, one.endLine)} ${one.kind} ${one.name}`)
            for (let at = from; at <= one.endLine; at++) {
              const text = `${at}\t${lines[at - 1] ?? ''}`
              room -= text.length + 1
              if (room < 0) {
                parts.push('', `(It is too long. Go on with read_file from line ${at}.)`)
                return parts.join('\n')
              }
              parts.push(text)
            }
          }
          return [...parts, ...notesOf(caveat ? [caveat] : [])].join('\n')
        },
      }
    },
  })

function notThere(file: CodeFile, symbol: string): string {
  const names = file.symbols.map(({ name }) => name)
  const caveat = caveatOf(file)
  const has = names.length > 0 ? ` It has: ${shortened(names.join(', '), 2_000)}` : ' Nothing is declared there.'
  return `${file.path} does not declare ${symbol}.${has}${caveat ? ` (${caveat})` : ''}`
}

/** The first line of the comment or the decorators right above. */
function commentAbove(lines: readonly string[], start: number): number {
  let from = start
  while (from > 1 && /^\s*(\/\/|\/\*|\*|#|--|@)/.test(lines[from - 2]!)) from--
  return from
}

const findDefinition = (reader: CodeReader) =>
  defineTool({
    name: 'find_definition',
    description:
      'Finds where a function, class, method, type, constant or table is declared, in the files as they are now. Name a method with its class, such as Widget.render, or alone.',
    input: z.strictObject({ symbol, path: where }),
    changes: false,
    async prepare({ symbol, path = '.' }) {
      const place = await reader.folder.locate(path)
      return {
        label: `Find where ${symbol} is declared${placeOf(place.path)}`,
        async run(signal) {
          const { files } = await filesIn(reader, path, signal)
          const word = lastPart(symbol)
          const hits: string[] = []
          const notes = new Set<string>()
          const broken: string[] = []
          for await (const { file } of reader.each(files.filter(hasSymbols), signal, (text) => text.includes(word))) {
            const found = file.symbols.filter((one) => isNamed(one, symbol))
            hits.push(...found.map((one) => `${file.path}:${span(one.startLine, one.endLine)} ${line(one)}`))
            if (file.problem === 'syntax_error') broken.push(file.path)
            if (!file.isParsed && found.length > 0) notes.add(TEXT_ONLY)
            if (hits.length > FOUND_MAX) break
          }
          if (hits.length > FOUND_MAX) notes.add(`There are more. Only the first ${FOUND_MAX} are shown.`)
          if (hits.length === 0) {
            hits.push(
              `No declaration of ${symbol} was found${placeOf(place.path)}. It can come from a package, or be declared inside of a function. search_files finds every mention.`,
            )
          }
          return [...hits.slice(0, FOUND_MAX), ...notesOf([...notes, ...brokenOf(broken)])].join('\n')
        },
      }
    },
  })

const IMPORTS = /^\s*(import|from|export\b.*\bfrom|use|using|require|#\s*include)\b|\brequire\(|^\s*}\s*from\b/

const findReferences = (reader: CodeReader) =>
  defineTool({
    name: 'find_references',
    description:
      'Finds the lines that mention a name as a whole word, and says for each whether it declares, imports, calls or only mentions it, and in which function it is. It goes by the name alone.',
    input: z.strictObject({
      symbol,
      path: where,
      limit: z.int().min(1).max(REFERENCES_MAX).optional().describe(`${REFERENCES_DEFAULT} when left out.`),
    }),
    changes: false,
    async prepare({ symbol, path = '.', limit = REFERENCES_DEFAULT }) {
      const place = await reader.folder.locate(path)
      return {
        label: `Find uses of ${symbol}${placeOf(place.path)}`,
        async run(signal) {
          const { files } = await filesIn(reader, path, signal)
          const word = escaped(lastPart(symbol))
          const { hits, isCut } = await searchText(
            {
              root: reader.folder.root,
              paths: files.filter(hasSymbols),
              // A word can begin or end with a sign that \b does not count, such as $.
              pattern: `(?<![\\w$])${word}(?![\\w$])`,
              flags: '',
              maxHits: limit,
              maxBytes: FILE_MAX_BYTES,
            },
            signal,
          )
          const read = new Map<string, CodeFile>()
          for await (const { file } of reader.each([...new Set(hits.map(({ path }) => path))], signal)) {
            read.set(file.path, file)
          }
          const called = new RegExp(`(?<![\\w$])${word}\\s*(<[^()]*>)?\\(`)
          const lines = hits.map(({ path, line, text }) => {
            const inside = (read.get(path)?.symbols ?? []).filter((one) => one.startLine <= line && line <= one.endLine)
            // Of those around it, the one that starts last is the closest.
            const closest = inside.sort((a, b) => b.startLine - a.startLine || a.endLine - b.endLine)[0]
            const declares = closest && isNamed(closest, lastPart(symbol)) && isHead(closest, line, text)
            const kind = declares
              ? 'declares'
              : IMPORTS.test(text)
                ? 'imports'
                : called.test(text)
                  ? 'calls'
                  : 'mentions'
            return `${path}:${line} ${kind}${closest && !declares ? ` in ${closest.name}` : ''}: ${shortened(text)}`
          })
          if (lines.length === 0) return `Nothing mentions ${symbol}${placeOf(place.path)}.`
          return [
            ...lines,
            ...notesOf([
              'Found by the name in the text. Something else with the same name is listed too.',
              ...(isCut ? [`There are more. Only the first ${limit} are shown.`] : []),
            ]),
          ].join('\n')
        },
      }
    },
  })

/** Whether the line is where the symbol gets its name, below its decorators and not in its body. */
const isHead = ({ startLine, signature }: CodeSymbolSeen, line: number, text: string) =>
  line === startLine || (signature.startsWith('@') && /^\s*(export\s+)?(async\s+)?(def|class|function)\b/.test(text))

interface Imported {
  from: string
  line: number
  names: string[]
  /** The file of the project that is meant, or null. */
  target: string | null
}

const isPython = (path: string) => /\.pyi?$/i.test(path)

/** The files that one import means: in Python, `from app import tables` can be the file app/tables.py. */
function targetsOf(finder: ImportFinder, path: string, from: string, names: { name: string }[]): string[] {
  const inside = isPython(path)
    ? names.flatMap(({ name }) =>
        name === '*' ? [] : [finder.find(path, from.endsWith('.') ? from + name : `${from}.${name}`)],
      )
    : []
  const all = [...inside, finder.find(path, from)].filter((found) => found !== null)
  return [...new Set(all)]
}

/** The line that holds the text of an import. The parser does not keep it. */
function lineOfImport(path: string, lines: readonly string[], from: string): number {
  const pattern = isPython(path)
    ? new RegExp(`^\\s*(from\\s+${escaped(from)}\\s+import\\b|import\\s+(.*[\\s,])?${escaped(from)}(\\s|,|$))`)
    : new RegExp(`(\\bimport\\b|\\bfrom\\b|\\brequire\\b).*["'\`]${escaped(from)}["'\`]`)
  const at = lines.findIndex((line) => pattern.test(line))
  const near = at < 0 ? lines.findIndex((line) => line.includes(from)) : at
  return Math.max(near, 0) + 1
}

const listImports = (reader: CodeReader) =>
  defineTool({
    name: 'list_imports',
    description:
      'Lists what a file imports: first files of this project, with their paths, then packages and everything else.',
    input: z.strictObject({ path }),
    changes: false,
    async prepare({ path }) {
      const place = await reader.folder.locate(path)
      return {
        label: `Imports of ${place.path}`,
        async run(signal) {
          const { file, lines } = await reader.open(place)
          const caveat = caveatOf(file)
          if (!file.isParsed) {
            const found = importsInText(file.path, lines)
            return [
              ...(found.length > 0
                ? found.map(({ line, text }) => `${file.path}:${line} ${text}`)
                : ['No import was found.']),
              ...notesOf([caveat!]),
            ].join('\n')
          }
          const finder = await reader.finder(await reader.all(signal))
          const bySource = new Map<string, Imported>()
          for (const { from, names } of file.imports) {
            const known = bySource.get(from)
            const own = names.map(({ name, as }) => (name === as || name === '*' ? as : `${name} as ${as}`))
            if (known) known.names.push(...own)
            else {
              const target = targetsOf(finder, file.path, from, names).join(', ') || null
              bySource.set(from, { from, line: lineOfImport(file.path, lines, from), names: own, target })
            }
          }
          const all = [...bySource.values()].sort((a, b) => a.line - b.line)
          const show = ({ from, line, names, target }: Imported) =>
            `${file.path}:${line} ${from}${target ? ` -> ${target}` : ''}${names.length > 0 ? ` (${names.join(', ')})` : ''}`
          const inside = all.filter(({ target }) => target !== null)
          const outside = all.filter(({ target }) => target === null)
          return [
            ...(inside.length > 0 ? ['From this project:', ...inside.map(show)] : ['Nothing from this project.']),
            ...(outside.length > 0 ? ['', 'From outside, or not found:', ...outside.map(show)] : []),
            ...notesOf(caveat ? [caveat] : []),
          ].join('\n')
        },
      }
    },
  })

const findImporters = (reader: CodeReader) =>
  defineTool({
    name: 'find_importers',
    description:
      'Finds the files that import a file of this project, or a package. Use it before you change or move a file. Only direct imports count.',
    input: z.strictObject({
      module: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .describe('A file such as src/app.ts, or the name of a package or module, such as react or app.core.'),
      path: where.describe('Only importers in this file or folder.'),
    }),
    changes: false,
    async prepare({ module, path = '.' }) {
      const place = await reader.folder.locate(path)
      return {
        label: `Find what imports ${module}${placeOf(place.path)}`,
        async run(signal) {
          const all = await reader.all(signal)
          const { files } = await filesIn(reader, path, signal)
          const target = await fileMeant(reader, all, module)
          const finder = await reader.finder(all)
          const isMeant = (from: string) =>
            from === module || from.startsWith(`${module}/`) || (!module.includes('/') && from.startsWith(`${module}.`))
          // For text, the name of the file without its ending has to do.
          const short = target ? target.path.replace(/^.*\//, '').replace(/\.[^.]+$/, '') : module
          const hits: string[] = []
          const notes = new Set<string>()
          const broken: string[] = []
          for await (const { file, text } of reader.each(files.filter(hasSymbols), signal)) {
            const lines = linesIn(text)
            if (!file.isParsed) {
              const word = new RegExp(`(?<![\\w])${escaped(short)}(?![\\w])`)
              const found = importsInText(file.path, lines).filter((one) => word.test(one.text))
              hits.push(...found.map(({ line, text }) => `${file.path}:${line} ${text}`))
              if (found.length > 0) notes.add(TEXT_ONLY)
              continue
            }
            const meant = file.imports.filter(({ from, names }) =>
              target ? targetsOf(finder, file.path, from, names).includes(target.path) : isMeant(from),
            )
            for (const from of new Set(meant.map((one) => one.from))) {
              const at = lineOfImport(file.path, lines, from)
              hits.push(`${file.path}:${at} ${shortened(lines[at - 1] ?? from)}`)
            }
            if (file.problem === 'syntax_error') broken.push(file.path)
          }
          if (hits.length === 0) hits.push(`Nothing${placeOf(place.path)} imports ${target?.path ?? module}.`)
          if (hits.length > FOUND_MAX) notes.add(`${hits.length - FOUND_MAX} more are not shown.`)
          return [...hits.slice(0, FOUND_MAX), ...notesOf([...notes, ...brokenOf(broken)])].join('\n')
        },
      }
    },
  })

/** The file, when the model gave a path. A name such as `react` or `app.core` is none. */
async function fileMeant({ folder }: CodeReader, all: readonly string[], module: string): Promise<Place | null> {
  // A name of a package can hold what no path may.
  const place = await folder.locate(module).catch((error: unknown) => {
    if (error instanceof ToolError) return null
    throw error
  })
  return place && all.includes(place.path) ? place : null
}

export const codeTools = (reader: CodeReader): AgentTool[] => [
  codeOutline(reader),
  readSymbol(reader),
  findDefinition(reader),
  findReferences(reader),
  listImports(reader),
  findImporters(reader),
]
