// How the files of one branch are related: who imports, calls and tests whom, which address leads to which function, and
// who uses which table. It gets what the reader found in each file and finds the files that are meant. A call is known
// through an import or in the same file. A method is `likely` when a file that defines it is imported. Everything else
// is left out: guessing by a name alone was wrong more often than right (docs/research/163-code-parsing-and-retrieval.md).
import type { CodeCertainty, CodeEdgeKind, CodeSymbolKind } from '@adlc/contracts'
import { posix } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import type { CodeFacts } from '../db/schema.js'

export interface IndexedFile {
  path: string
  facts: CodeFacts
  /** By position. */
  symbols: { name: string; container: string | null; kind: CodeSymbolKind }[]
}

export interface Edge {
  kind: CodeEdgeKind
  fromPath: string
  /** With its class, or a route such as `GET /users`. Empty when the whole file is meant. */
  fromSymbol: string
  toPath: string
  toSymbol: string
  certainty: CodeCertainty
  times: number
}

export const nameOf = ({ name, container }: { name: string; container: string | null }) =>
  container ? `${container}.${name}` : name

const TEST_FILE =
  /\.(test|spec|cy)\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.py$|_test\.py$|(^|\/)(__tests__|e2e)\/[^/]+\.[cm]?[jt]sx?$/
export const isTestFile = (path: string) => TEST_FILE.test(path)

/** The files that say what an import path means. */
export const isConfigFile = (path: string) => /(^|\/)(package|jsconfig|tsconfig[^/]*)\.json$/.test(path)

/** Names that every object has. A method called like this says nothing about where it goes. */
const BUILT_IN = new Set(
  [Array, String, Map, Set, Promise, Object, Number, RegExp, Date, Function, Buffer, URL, Headers, Response].flatMap(
    (type) => [...Object.getOwnPropertyNames(type), ...Object.getOwnPropertyNames(type.prototype)],
  ),
)
/** The same for Python. */
for (const name of 'append extend items update pop add remove strip split format encode decode read write close execute'.split(
  ' ',
))
  BUILT_IN.add(name)

/** A test without a subject of its own name can be about any of these. More say nothing. */
const SUBJECTS_MAX = 5
/** Postgres has a limit for the length of an entry in an index. */
const EDGE_TEXT_MAX = 2_000
/** After this many files, others get their turn. */
const FILES_AT_ONCE = 25

// From the text of an import to a file.

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/** JSON as tsconfig files have it, with comments and commas at the end. */
export function looseJson(text: string): Json {
  const plain = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, string?: string) => string ?? '')
  try {
    const value: unknown = JSON.parse(
      plain.replace(/("(?:\\.|[^"\\])*")|,(\s*[}\]])/g, (_, string, end) => string ?? end),
    )
    return isObject(value) ? value : {}
  } catch {
    return {}
  }
}

/** The first path in what an entry of `exports` says. */
function targetOf(entry: unknown): string | null {
  if (typeof entry === 'string') return entry
  if (!isObject(entry)) return null
  for (const key of ['source', 'import', 'default', 'require', 'types', ...Object.keys(entry)]) {
    const target = targetOf(entry[key])
    if (target) return target
  }
  return null
}

const SCRIPT_ENDINGS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.d.ts']

class Finder {
  /** The packages of the repository, by name. */
  private readonly packages = new Map<string, { dir: string; json: Json }>()
  /** The aliases of a folder: what stands before and after the star, and where it leads. */
  private readonly aliases = new Map<string, { before: string; after: string; targets: string[] }[]>()
  private readonly known = new Map<string, string | null>()

  constructor(
    private readonly paths: ReadonlySet<string>,
    configs: ReadonlyMap<string, string>,
  ) {
    for (const [path, text] of configs) {
      const dir = posix.dirname(path)
      const json = looseJson(text)
      if (posix.basename(path) === 'package.json') {
        if (typeof json.name === 'string') this.packages.set(json.name, { dir, json })
        continue
      }
      const options = isObject(json.compilerOptions) ? json.compilerOptions : {}
      const base = posix.join(dir, typeof options.baseUrl === 'string' ? options.baseUrl : '.')
      const found = this.aliases.get(dir) ?? []
      for (const [alias, targets] of Object.entries(isObject(options.paths) ? options.paths : {})) {
        if (!Array.isArray(targets)) continue
        const [before = '', after = ''] = alias.split('*')
        const strings = targets.filter((target) => typeof target === 'string')
        found.push({ before, after, targets: strings.map((target) => posix.join(base, target)) })
      }
      if (typeof options.baseUrl === 'string') found.push({ before: '', after: '', targets: [`${base}/*`] })
      this.aliases.set(dir, found)
    }
  }

  find(from: string, text: string): string | null {
    const python = /\.pyi?$/.test(from)
    const key = `${posix.dirname(from)}\n${python}\n${text}`
    let found = this.known.get(key)
    if (found === undefined) {
      found = python ? this.python(from, text) : this.script(from, text)
      this.known.set(key, found)
    }
    return found
  }

  private file(path: string): string | null {
    const base = posix.normalize(path)
    if (this.paths.has(base)) return base
    // `./x.js` in TypeScript means x.ts.
    const plain = base.replace(/\.[cm]?jsx?$/, '')
    for (const start of plain === base ? [base, `${base}/index`] : [plain]) {
      const ending = SCRIPT_ENDINGS.find((one) => this.paths.has(start + one))
      if (ending) return start + ending
    }
    return null
  }

  private script(from: string, text: string): string | null {
    if (text.startsWith('.')) return this.file(posix.join(posix.dirname(from), text))
    for (let dir = posix.dirname(from); ; dir = posix.dirname(dir)) {
      for (const { before, after, targets } of this.aliases.get(dir) ?? []) {
        if (!text.startsWith(before) || !text.endsWith(after)) continue
        const middle = text.slice(before.length, text.length - after.length)
        for (const target of targets) {
          const found = this.file(target.replace('*', middle))
          if (found) return found
        }
      }
      if (dir === '.' || dir === '/') break
    }
    const name = text.split('/', text.startsWith('@') ? 2 : 1).join('/')
    const found = this.packages.get(name)
    if (!found) return null
    const { dir, json } = found
    const rest = text.slice(name.length)
    const exports = isObject(json.exports) ? json.exports[`.${rest}`] : rest ? null : json.exports
    const target = targetOf(exports) ?? (rest ? null : (targetOf(json.types) ?? targetOf(json.main)))
    const candidates = target ? [target, target.replace(/(^|\/)(dist|build|lib)\//, '$1src/')] : []
    for (const candidate of [...candidates, ...(rest ? [`.${rest}`, `./src${rest}`] : ['./src/index', './index'])]) {
      const file = this.file(posix.join(dir, candidate.replace(/\.d\.ts$/, '.js')))
      if (file) return file
    }
    return null
  }

  private python(from: string, text: string): string | null {
    const [, dots, module] = /^(\.*)(.*)$/.exec(text)!
    const path = module!.replaceAll('.', '/')
    const at = (dir: string) =>
      [`${path}.py`, `${path}/__init__.py`, `${path}.pyi`, ...(path ? [] : ['__init__.py'])]
        .map((file) => posix.normalize(posix.join(dir, file)))
        .find((file) => this.paths.has(file)) ?? null
    let dir = posix.dirname(from)
    if (dots) {
      for (let i = 1; i < dots.length; i++) dir = posix.dirname(dir)
      return at(dir)
    }
    for (; ; dir = posix.dirname(dir)) {
      const found = at(dir) ?? at(posix.join(dir, 'src'))
      if (found) return found
      if (dir === '.' || dir === '/') return null
    }
  }
}

// From a name to a symbol.

interface Place {
  path: string
  /** Null for the whole file. */
  symbol: IndexedFile['symbols'][number] | null
}

interface Lookup {
  symbols: Map<string, IndexedFile['symbols'][number]>
  /** By the name in this file. */
  imports: Map<string, { from: string; name: string }>
  methods: Map<string, IndexedFile['symbols'][number][]>
}

/** The address of a page or a handler in the app router of Next.js, or null. */
function nextRouteOf(path: string): { kind: 'page' | 'route'; address: string } | null {
  const match = /(?:^|\/)app\/(?:(.*)\/)?(page|route)\.[jt]sx?$/.exec(path)
  if (!match) return null
  const parts = (match[1] ?? '').split('/').filter((part) => part && !/^\(.*\)$|^@/.test(part))
  return { kind: match[2] as 'page' | 'route', address: `/${parts.join('/')}` }
}

/** All relations of the branch, each once. `configs` are the texts of the files for which `isConfigFile` holds. */
export async function relationsOf(
  files: IndexedFile[],
  paths: ReadonlySet<string>,
  configs: ReadonlyMap<string, string>,
): Promise<Edge[]> {
  const finder = new Finder(paths, configs)
  const byPath = new Map(files.map((file) => [file.path, file]))
  const lookups = new Map<string, Lookup>()
  for (const { path, symbols, facts } of files) {
    const lookup: Lookup = { symbols: new Map(), imports: new Map(), methods: new Map() }
    for (const symbol of symbols) {
      if (symbol.container === null) lookup.symbols.set(symbol.name, symbol)
      else lookup.methods.set(symbol.name, [...(lookup.methods.get(symbol.name) ?? []), symbol])
    }
    for (const { from, names } of facts.imports)
      for (const { name, as } of names) lookup.imports.set(as, { from, name })
    lookups.set(path, lookup)
  }

  /** Where a name of a file comes from, also through files that only pass it on. */
  function lookUp(path: string | null, name: string, seen = new Set<string>()): Place | null {
    if (path === null || seen.has(`${path}\n${name}`)) return null
    seen.add(`${path}\n${name}`)
    const [file, lookup] = [byPath.get(path), lookups.get(path)]
    if (!file || !lookup) return null
    if (name === '*') return { path, symbol: null }
    const own = lookup.symbols.get(name)
    if (own) return { path, symbol: own }
    for (const { from, name: other, as } of file.facts.reexports) {
      if (as !== name) continue
      const found = lookUp(from === '' ? path : finder.find(path, from), other, seen)
      if (found) return found
    }
    const imported = lookup.imports.get(name)
    if (imported) return lookUp(finder.find(path, imported.from), imported.name, seen) ?? submodule(path, imported)
    for (const { from, as } of file.facts.reexports) {
      if (as !== '*') continue
      const found = lookUp(finder.find(path, from), name, seen)
      if (found) return found
    }
    return null
  }

  /** `from app.db import tables` in Python can mean the file app/db/tables.py. */
  function submodule(path: string, { from, name }: { from: string; name: string }): Place | null {
    if (!/\.pyi?$/.test(path) || name === '*') return null
    const found = finder.find(path, /\.$/.test(from) ? from + name : `${from}.${name}`)
    return found ? { path: found, symbol: null } : null
  }

  const edges = new Map<string, Edge>()
  const add = (
    kind: CodeEdgeKind,
    from: Omit<Place, 'symbol'> & { name: string },
    to: Place,
    certainty: CodeCertainty,
  ) => {
    const toSymbol = to.symbol ? nameOf(to.symbol) : ''
    if (from.path === to.path && (from.name === toSymbol || (kind === 'imports' && toSymbol === ''))) return
    const edge = { kind, fromPath: from.path, fromSymbol: from.name, toPath: to.path, toSymbol, certainty, times: 1 }
    const text = [edge.fromPath, edge.fromSymbol, kind, edge.toPath, toSymbol].join('\n')
    if (Buffer.byteLength(text) > EDGE_TEXT_MAX) return
    const known = edges.get(text)
    if (!known) edges.set(text, edge)
    else {
      known.times++
      if (certainty === 'certain') known.certainty = certainty
    }
  }

  for (const [i, { path, facts, symbols }] of files.entries()) {
    if (i % FILES_AT_ONCE === 0) await setImmediate()
    const lookup = lookups.get(path)!
    const inside = (at: number | null) => ({ path, name: at === null || !symbols[at] ? '' : nameOf(symbols[at]) })
    const whole = { path, name: '' }
    const imported = new Set<string>()

    for (const { from, names } of facts.imports) {
      const target = finder.find(path, from)
      if (names.length === 0 && target) {
        imported.add(target)
        add('imports', whole, { path: target, symbol: null }, 'certain')
      }
      for (const name of names) {
        const place = lookUp(target, name.name) ?? submodule(path, { from, name: name.name })
        const found = place ?? (target ? { path: target, symbol: null } : null)
        if (!found) continue
        imported.add(found.path)
        add('imports', whole, found, 'certain')
      }
    }
    for (const { from, name } of facts.reexports) {
      const target = from === '' ? null : finder.find(path, from)
      if (target) add('imports', whole, lookUp(target, name) ?? { path: target, symbol: null }, 'certain')
    }

    const toCode = (at: number | null, to: Place, certainty: CodeCertainty) => {
      if (to.symbol?.kind === 'table') add('uses_table', inside(at), to, 'certain')
      else if (to.symbol && !['constant', 'type'].includes(to.symbol.kind)) add('calls', inside(at), to, certainty)
    }
    for (const { name, on, at } of facts.calls) {
      if (on === null) {
        const place = lookUp(path, name)
        if (place) toCode(at, place, 'certain')
        continue
      }
      if (on === 'this') {
        const container = at === null ? null : (symbols[at]?.container ?? symbols[at]?.name)
        const own = lookup.methods.get(name)?.find((method) => method.container === container)
        if (own) add('calls', inside(at), { path, symbol: own }, 'certain')
        continue
      }
      const module = lookUp(path, on)
      if (module?.symbol === null) {
        const place = lookUp(module.path, name)
        if (place) toCode(at, place, 'certain')
        continue
      }
      const near = [path, ...imported].flatMap((one) =>
        (lookups.get(one)?.methods.get(name) ?? []).map((symbol) => ({ path: one, symbol })),
      )
      // Called on a class that is known, or on something whose class can only be one.
      const named = near.filter(({ symbol }) => symbol.container === module?.symbol?.name)
      if (named.length === 1) add('calls', inside(at), named[0]!, 'certain')
      else if (near.length === 1 && !BUILT_IN.has(name)) add('calls', inside(at), near[0]!, 'likely')
    }
    for (const { name, at } of facts.uses) {
      const place = lookUp(path, name)
      // A function that is passed on is probably called. A class can be meant as a type, which is only an import.
      if (place?.symbol && place.symbol.kind !== 'class') toCode(at, place, 'likely')
    }

    for (const { method, path: address, handlers } of facts.routes) {
      for (const handler of handlers) {
        const place = lookUp(path, handler)
        const isFunction = place?.symbol && !['constant', 'type', 'table'].includes(place.symbol.kind)
        const certainty = handlers.length === 1 ? 'certain' : 'likely'
        if (isFunction) add('routes_to', { path, name: `${method} ${address}` }, place, certainty)
      }
    }
    const next = nextRouteOf(path)
    if (next?.kind === 'page') {
      const place = lookUp(path, 'default')
      if (place) add('routes_to', { path, name: `PAGE ${next.address}` }, place, 'certain')
    } else if (next) {
      for (const symbol of symbols) {
        if (!symbol.container && /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(symbol.name))
          add('routes_to', { path, name: `${symbol.name} ${next.address}` }, { path, symbol }, 'certain')
      }
    }

    if (isTestFile(path)) {
      const subjects = [...imported].filter((one) => !isTestFile(one) && one !== path)
      const own = subjectOf(path, paths, subjects)
      const found = own ? [own] : subjects.length <= SUBJECTS_MAX ? subjects : []
      for (const subject of found) add('tests', whole, { path: subject, symbol: null }, own ? 'certain' : 'likely')
    }
  }
  return [...edges.values()]
}

/** The file with the name of the test: payments.db.test.ts is about payments.ts, and test_runs_db.py about runs.py. */
function subjectOf(test: string, paths: ReadonlySet<string>, imported: string[]): string | null {
  const [dir, base] = [posix.dirname(test), posix.basename(test)]
  const python = /\.py$/.test(base)
  let name = python ? base.replace(/^test_|(_test)?\.py$/g, '') : base.replace(/(\.(test|spec|cy))?\.[cm]?[jt]sx?$/, '')
  const endings = python ? ['.py'] : SCRIPT_ENDINGS
  while (name) {
    const near = endings.map((ending) => posix.normalize(`${dir}/${name}${ending}`)).find((path) => paths.has(path))
    if (near && near !== test) return near
    const named = imported.filter((path) => endings.some((ending) => posix.basename(path) === name + ending))
    if (named.length === 1) return named[0]!
    const shorter = name.replace(python ? /_[^_]+$/ : /\.[^.]+$/, '')
    if (shorter === name) return null
    name = shorter
  }
  return null
}
