// Reads one file as code: its symbols, what it says about other files, and the pieces it is cut into. It knows nothing
// of the other files, so the result belongs to the text alone and is kept with it. Which file an import means is decided
// later, in relations.ts. The rules and their limits are measured in docs/research/163-code-parsing-and-retrieval.md.
import {
  CODE_PARSE_MAX_BYTES,
  type CodeLanguage,
  type CodeProblem,
  type CodeSymbol,
  type CodeSymbolKind,
} from '@adlc/contracts'
import treeSitter, { type Node, type Parser as TreeParser, type Tree } from '@vscode/tree-sitter-wasm'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { CodeFacts } from './facts.js'

/** Raise it when this file gives another result for the same text. Every file is then read again. */
export const READER_VERSION = 1

/** The longest piece, in characters that are not spaces: about one function. */
const PIECE_MAX = 1_600
/** A shorter piece is joined with the next one, when there is room. */
const PIECE_MIN = 200
const SIGNATURE_MAX = 300
/** Postgres has a limit for the length of an entry in an index. */
const NAME_MAX = 200
/** A file of the largest size takes about a tenth of this. */
const PARSE_MAX_MS = 1_000
/** A file with more than this says nothing useful about each. */
const FACTS_MAX = 5_000

export type SymbolRead = Omit<CodeSymbol, 'path'>
export interface PieceRead {
  startLine: number
  endLine: number
}

export interface FileRead {
  language: CodeLanguage | null
  problem: CodeProblem['problem'] | null
  symbols: SymbolRead[]
  pieces: PieceRead[]
  facts: CodeFacts
}

const GRAMMARS = {
  ts: { language: 'typescript', grammar: 'typescript' },
  mts: { language: 'typescript', grammar: 'typescript' },
  cts: { language: 'typescript', grammar: 'typescript' },
  tsx: { language: 'typescript', grammar: 'tsx' },
  js: { language: 'javascript', grammar: 'javascript' },
  mjs: { language: 'javascript', grammar: 'javascript' },
  cjs: { language: 'javascript', grammar: 'javascript' },
  jsx: { language: 'javascript', grammar: 'javascript' },
  py: { language: 'python', grammar: 'python' },
  pyi: { language: 'python', grammar: 'python' },
} as const satisfies Record<string, { language: CodeLanguage; grammar: string }>

const extensionOf = (path: string) => /\.([a-z]+)$/.exec(path.toLowerCase())?.[1] ?? ''

export function languageOf(path: string): CodeLanguage | null {
  const extension = extensionOf(path)
  if (extension === 'sql') return 'sql'
  return Object.hasOwn(GRAMMARS, extension) ? GRAMMARS[extension as keyof typeof GRAMMARS].language : null
}

const parsers = new Map<string, Promise<TreeParser>>()
let started: Promise<void> | null = null

let grammars: string | null = null
/** Where the files of the parser are, for a program that is bundled into one file. Call it before the first file. */
export function useGrammars(folder: string): void {
  grammars = folder
}
const grammarFile = (name: string) => {
  grammars ??= dirname(createRequire(import.meta.url).resolve('@vscode/tree-sitter-wasm/wasm/tree-sitter.wasm'))
  return join(grammars, name)
}
/** What a program that is bundled has to bring along. */
export const GRAMMAR_FILES: readonly string[] = [
  'tree-sitter.wasm',
  ...new Set(Object.values(GRAMMARS).map(({ grammar }) => `tree-sitter-${grammar}.wasm`)),
]

/** One parser for each grammar, made when the first file needs it. */
function parserFor(grammar: string): Promise<TreeParser> {
  let parser = parsers.get(grammar)
  if (!parser) {
    parser = (async () => {
      await (started ??= treeSitter.Parser.init({ locateFile: grammarFile }))
      const made = new treeSitter.Parser()
      made.setLanguage(await treeSitter.Language.load(grammarFile(`tree-sitter-${grammar}.wasm`)))
      return made
    })()
    parsers.set(grammar, parser)
  }
  return parser
}

const noFacts = (): CodeFacts => ({ imports: [], reexports: [], calls: [], uses: [], routes: [] })

export async function readCode(path: string, text: string): Promise<FileRead> {
  const language = languageOf(path)
  const plain = (problem: FileRead['problem'] = null): FileRead => ({
    language,
    problem,
    symbols: language === 'sql' ? tablesOfSql(text) : [],
    pieces: piecesOfText(text),
    facts: noFacts(),
  })
  if (language === null || language === 'sql') return plain()
  if (Buffer.byteLength(text) > CODE_PARSE_MAX_BYTES) return plain('too_large')

  const { grammar } = GRAMMARS[extensionOf(path) as keyof typeof GRAMMARS]
  let tree: Tree | null = null
  try {
    tree = parse(await parserFor(grammar), text)
    if (!tree) return plain('failed')
    const root = tree.rootNode
    const file = language === 'python' ? new PythonFile(root) : new ScriptFile(root, /\.[jt]sx$/i.test(path))
    return {
      language,
      // Most of a file with a mistake can still be read.
      problem: root.hasError ? 'syntax_error' : null,
      symbols: file.symbols,
      pieces: piecesOf(root, text),
      facts: file.finish(),
    }
  } catch {
    // Such as code that is nested thousands of levels deep. After that, all parsers are made again: they share memory.
    parsers.clear()
    return plain('failed')
  } finally {
    // Its memory is outside of JavaScript, so nobody else frees it.
    tree?.delete()
  }
}

/** Null when it takes too long. */
function parse(parser: TreeParser, text: string): Tree | null {
  const end = performance.now() + PARSE_MAX_MS
  // It stops when the callback says true, which the types leave out.
  const tree = parser.parse(text, null, { progressCallback: () => performance.now() > end })
  if (!tree) parser.reset()
  return tree
}

// What both languages share.

const childrenOf = (node: Node): Node[] => node.namedChildren.filter((child) => child !== null)
const lineOf = (node: Node) => node.startPosition.row + 1
/** A node that ends with a line break ends on the line before. */
const lastLineOf = (node: Node) =>
  node.endPosition.column === 0 && node.endPosition.row > node.startPosition.row
    ? node.endPosition.row
    : node.endPosition.row + 1

const shorten = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > SIGNATURE_MAX ? `${line.slice(0, SIGNATURE_MAX - 1)}…` : line
}

/** What a string literal says, or null when it is not one or is put together from parts. */
function literalOf(node: Node | null | undefined): string | null {
  if (!node) return null
  if (node.type === 'string') return /^[a-z]*(?:"""|'''|"|')([\s\S]*?)(?:"""|'''|"|')$/i.exec(node.text)?.[1] ?? null
  return node.type === 'template_string' && childrenOf(node).every(({ type }) => type === 'string_fragment')
    ? node.text.slice(1, -1)
    : null
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'all']

abstract class CodeFile {
  readonly symbols: SymbolRead[] = []
  protected readonly facts = noFacts()
  private readonly calls = new Set<string>()
  private readonly uses = new Set<string>()

  /** The names that can lead to other files. Uses of anything else are not worth keeping. */
  protected readonly known = new Set<string>()

  finish(): CodeFacts {
    const { imports, reexports, calls, uses, routes } = this.facts
    return {
      imports,
      reexports,
      calls: calls.slice(0, FACTS_MAX),
      // A use counts only for names that were imported, which is known when the whole file was read.
      uses: uses.filter(({ name }) => this.known.has(name)).slice(0, FACTS_MAX),
      routes,
    }
  }

  protected add(
    name: string,
    kind: CodeSymbolKind,
    node: Node,
    signature: string,
    exported: boolean,
    container: string | null = null,
  ): number {
    const place = { startLine: lineOf(node), endLine: Math.max(lineOf(node), lastLineOf(node)) }
    this.symbols.push({
      name: name.slice(0, NAME_MAX),
      container: container?.slice(0, NAME_MAX) ?? null,
      kind,
      signature: shorten(signature),
      exported,
      ...place,
    })
    return this.symbols.length - 1
  }

  protected call(name: string, on: string | null, at: number | null): void {
    const key = JSON.stringify([name, on, at])
    if (this.calls.has(key)) return
    this.calls.add(key)
    this.facts.calls.push({ name, on, at })
  }

  protected use(name: string, at: number | null): void {
    const key = `${at} ${name}`
    if (this.uses.has(key)) return
    this.uses.add(key)
    this.facts.uses.push({ name, at })
  }

  protected import(from: string | null, names: { name: string; as: string }[]): void {
    if (from === null) return
    this.facts.imports.push({ from, names })
    for (const { as } of names) this.known.add(as)
  }
}

/** The text of a node up to its body. */
const headOf = (node: Node, body: Node | null, from: Node = node) =>
  body ? from.text.slice(0, body.startIndex - from.startIndex) : from.text

const TABLE_CALLS = /^(pgTable|mysqlTable|sqliteTable|Table)$/
const APPS = /^(app|router|routes?|server|api|fastify|blueprint|bp)$|(App|Router|Server|_router|_app|_bp)$/

// TypeScript and JavaScript.

const FUNCTIONS = ['arrow_function', 'function_expression', 'generator_function']

class ScriptFile extends CodeFile {
  constructor(
    root: Node,
    private readonly mayHaveComponents: boolean,
  ) {
    super()
    for (const node of childrenOf(root)) this.statement(node)
  }

  /** A statement at the top of the file. `outer` is the export around it. */
  private statement(node: Node, outer: Node | null = null): void {
    const exported = outer !== null
    const whole = outer ?? node
    const name = node.childForFieldName('name')?.text
    const body = node.childForFieldName('body')
    switch (node.type) {
      case 'import_statement':
        return this.importOf(node)
      case 'export_statement':
        return this.exportOf(node)
      case 'function_declaration':
      case 'generator_function_declaration':
      case 'function_signature': {
        const at = this.add(name ?? 'default', this.kindOf(name), whole, headOf(node, body, whole), exported)
        return this.inside(node, at)
      }
      case 'class_declaration':
      case 'abstract_class_declaration':
      case 'class':
        return this.classOf(node, whole, name ?? 'default', exported)
      case 'interface_declaration':
      case 'type_alias_declaration':
      case 'enum_declaration': {
        const at = this.add(name!, 'type', whole, whole.text, exported)
        return this.inside(node, at)
      }
      case 'lexical_declaration':
      case 'variable_declaration':
        for (const one of childrenOf(node)) if (one.type === 'variable_declarator') this.variable(one, whole, exported)
        return
      case 'ambient_declaration':
        for (const one of childrenOf(node)) this.statement(one, outer)
        return
      default:
        return this.inside(node, null)
    }
  }

  private kindOf(name = ''): CodeSymbolKind {
    return this.mayHaveComponents && /^[A-Z]/.test(name) ? 'component' : 'function'
  }

  private variable(node: Node, whole: Node, exported: boolean): void {
    const target = node.childForFieldName('name')!
    const value = node.childForFieldName('value')
    const required = value?.type === 'call_expression' && value.childForFieldName('function')?.text === 'require'
    if (required) {
      const from = literalOf(childrenOf(value.childForFieldName('arguments')!)[0])
      const names =
        target.type === 'identifier'
          ? [{ name: '*', as: target.text }]
          : childrenOf(target).flatMap((part) => {
              if (part.type === 'shorthand_property_identifier_pattern') return [{ name: part.text, as: part.text }]
              const [key, as] = [part.childForFieldName('key'), part.childForFieldName('value')]
              return key && as?.type === 'identifier' ? [{ name: key.text, as: as.text }] : []
            })
      return this.import(from, names)
    }
    if (target.type !== 'identifier') return this.inside(node, null)
    const name = target.text
    const isFunction = value !== null && FUNCTIONS.includes(value.type)
    const callee = value?.type === 'call_expression' ? value.childForFieldName('function')?.text : undefined
    const kind: CodeSymbolKind =
      callee && TABLE_CALLS.test(callee)
        ? 'table'
        : isFunction || (callee && /^(React\.)?(forwardRef|memo)$/.test(callee))
          ? this.kindOf(name)
          : 'constant'
    if (kind === 'table') this.known.add(name)
    const body = isFunction ? value.childForFieldName('body') : null
    const at = this.add(name, kind, whole, headOf(whole, body), exported)
    this.inside(node, at)
  }

  private classOf(node: Node, whole: Node, name: string, exported: boolean): void {
    const body = node.childForFieldName('body')
    const at = this.add(name, 'class', whole, headOf(node, body, whole), exported)
    for (const child of childrenOf(node)) if (child.id !== body?.id) this.inside(child, at)
    for (const member of body ? childrenOf(body) : []) {
      const value = member.childForFieldName('value')
      const isMethod =
        ['method_definition', 'abstract_method_signature', 'method_signature'].includes(member.type) ||
        (value !== null && FUNCTIONS.includes(value.type))
      const called = member.childForFieldName('name')?.text ?? member.childForFieldName('property')?.text
      if (!isMethod || !called || called === 'constructor') {
        this.inside(member, at)
        continue
      }
      const own = member.childForFieldName('body') ?? value?.childForFieldName('body') ?? null
      const isPrivate = /^#|^(private|protected)\b/.test(member.text)
      this.inside(member, this.add(called, 'method', member, headOf(member, own), exported && !isPrivate, name))
    }
  }

  private importOf(node: Node): void {
    const names: { name: string; as: string }[] = []
    const clause = childrenOf(node).find(({ type }) => type === 'import_clause')
    for (const part of clause ? childrenOf(clause) : []) {
      if (part.type === 'identifier') names.push({ name: 'default', as: part.text })
      if (part.type === 'namespace_import') names.push({ name: '*', as: childrenOf(part)[0]!.text })
      if (part.type === 'named_imports') names.push(...this.specifiers(part, 'import_specifier'))
    }
    this.import(literalOf(node.childForFieldName('source')), names)
  }

  private specifiers(node: Node, type: string): { name: string; as: string }[] {
    return childrenOf(node)
      .filter((part) => part.type === type)
      .map((part) => {
        const name = part.childForFieldName('name')!.text
        return { name, as: part.childForFieldName('alias')?.text ?? name }
      })
  }

  private exportOf(node: Node): void {
    const from = literalOf(node.childForFieldName('source'))
    const clause = childrenOf(node).find(({ type }) => type === 'export_clause')
    if (from !== null) {
      const names = clause ? this.specifiers(clause, 'export_specifier') : []
      const space = childrenOf(node).find(({ type }) => type === 'namespace_export')
      if (space) names.push({ name: '*', as: childrenOf(space)[0]!.text })
      else if (!clause) names.push({ name: '*', as: '*' })
      for (const name of names) this.facts.reexports.push({ from, ...name })
      return
    }
    const isDefault = node.children.some((child) => child?.type === 'default')
    // `export { a as b }` of something in this file.
    for (const { name, as } of clause ? this.specifiers(clause, 'export_specifier') : []) {
      if (name !== as) this.facts.reexports.push({ from: '', name, as })
      const symbol = this.symbols.find((one) => one.name === name && one.container === null)
      if (symbol) symbol.exported = true
    }
    const declaration = node.childForFieldName('declaration') ?? node.childForFieldName('value')
    if (!declaration) return
    if (isDefault) {
      const name = declaration.type === 'identifier' ? declaration.text : declaration.childForFieldName('name')?.text
      if (name) this.facts.reexports.push({ from: '', name, as: 'default' })
      if (FUNCTIONS.includes(declaration.type)) {
        const body = declaration.childForFieldName('body')
        return this.inside(declaration, this.add('default', this.kindOf('Default'), node, headOf(node, body), true))
      }
    }
    this.statement(declaration, node)
  }

  /** Everything below: calls, uses and routes. `at` is the symbol it is in. */
  private inside(node: Node, at: number | null): void {
    switch (node.type) {
      case 'call_expression':
      case 'new_expression': {
        const callee = node.childForFieldName('function') ?? node.childForFieldName('constructor')
        if (callee?.type === 'identifier') this.call(callee.text, null, at)
        else if (callee?.type === 'member_expression') this.member(node, callee, at)
        if (callee?.type === 'import') this.import(literalOf(node.childForFieldName('arguments')?.namedChildren[0]), [])
        for (const child of childrenOf(node)) if (child.type !== 'identifier') this.inside(child, at)
        return
      }
      case 'jsx_opening_element':
      case 'jsx_self_closing_element': {
        const name = node.childForFieldName('name')
        if (name?.type === 'identifier' && /^[A-Z]/.test(name.text)) this.call(name.text, null, at)
        for (const child of childrenOf(node)) if (child.id !== name?.id) this.inside(child, at)
        return
      }
      case 'identifier':
      case 'type_identifier':
      case 'shorthand_property_identifier':
        return this.use(node.text, at)
      default:
        for (const child of childrenOf(node)) this.inside(child, at)
    }
  }

  private member(call: Node, callee: Node, at: number | null): void {
    const object = callee.childForFieldName('object')!
    const name = callee.childForFieldName('property')!.text
    const on = object.type === 'identifier' || object.type === 'this' ? object.text : '?'
    this.call(name, on, at)
    if (!METHODS.includes(name) || !APPS.test(on)) return
    const [first, ...others] = childrenOf(call.childForFieldName('arguments')!)
    const path = literalOf(first)
    const last = others.at(-1)
    if (!path?.startsWith('/') || !last) return
    this.facts.routes.push({ method: name.toUpperCase(), path, handlers: this.handlersOf(last), at })
  }

  /** A function that is named, or what a function written in place calls. */
  private handlersOf(node: Node): string[] {
    if (node.type === 'identifier') return [node.text]
    if (!FUNCTIONS.includes(node.type)) return []
    const names = node.descendantsOfType('call_expression').flatMap((call) => {
      const callee = call?.childForFieldName('function')
      return callee?.type === 'identifier' ? [callee.text] : []
    })
    return [...new Set(names)].slice(0, 5)
  }
}

// Python.

class PythonFile extends CodeFile {
  constructor(root: Node) {
    super()
    for (const node of childrenOf(root)) this.statement(node)
  }

  private statement(node: Node, whole: Node = node, container: string | null = null): void {
    switch (node.type) {
      case 'import_statement':
      case 'import_from_statement':
        return this.importOf(node)
      case 'decorated_definition': {
        const definition = node.childForFieldName('definition')!
        const routes = this.routesOf(node, definition.childForFieldName('name')?.text)
        this.statement(definition, node, container)
        const at = this.symbols.length - 1
        for (const route of routes) this.facts.routes.push({ ...route, at })
        for (const child of childrenOf(node)) if (child.type === 'decorator') this.inside(child, at)
        return
      }
      case 'function_definition': {
        const name = node.childForFieldName('name')!.text
        const head = headOf(node, node.childForFieldName('body'), whole)
        const at = this.add(name, container ? 'method' : 'function', whole, head, !name.startsWith('_'), container)
        return this.inside(node, at)
      }
      case 'class_definition': {
        const name = node.childForFieldName('name')!.text
        const body = node.childForFieldName('body')!
        const members = childrenOf(body)
        const isTable = members.some(({ text }) => /^__tablename__\s*[=:]/.test(text))
        if (isTable) this.known.add(name)
        const kind = isTable ? 'table' : 'class'
        const at = this.add(name, kind, whole, headOf(node, body, whole), !name.startsWith('_'))
        for (const child of childrenOf(node)) if (child.id !== body.id) this.inside(child, at)
        for (const member of members) {
          if (['function_definition', 'decorated_definition'].includes(member.type))
            this.statement(member, member, name)
          else this.inside(member, at)
        }
        return
      }
      case 'expression_statement': {
        const assignment = childrenOf(node)[0]
        const target = assignment?.type === 'assignment' ? assignment.childForFieldName('left') : null
        if (target?.type !== 'identifier') return this.inside(node, null)
        const value = assignment!.childForFieldName('right')
        const callee = value?.type === 'call' ? value.childForFieldName('function')?.text : undefined
        const isTable = callee !== undefined && /(^|\.)Table$/.test(callee)
        if (isTable) this.known.add(target.text)
        const kind = isTable ? 'table' : 'constant'
        return this.inside(node, this.add(target.text, kind, node, node.text, !target.text.startsWith('_')))
      }
      case 'if_statement':
      case 'try_statement':
      case 'block':
      case 'else_clause':
      case 'except_clause':
        // Such as `if TYPE_CHECKING:` and `try: import x`.
        for (const child of childrenOf(node)) this.statement(child)
        return
      default:
        return this.inside(node, null)
    }
  }

  private importOf(node: Node): void {
    const module = node.childForFieldName('module_name')
    const names = childrenOf(node)
      .filter((part) => part.id !== module?.id && ['dotted_name', 'aliased_import'].includes(part.type))
      .map((part) => {
        const name = (part.childForFieldName('name') ?? part).text
        return { name, as: part.childForFieldName('alias')?.text ?? name }
      })
    if (module) {
      const everything = childrenOf(node).some(({ type }) => type === 'wildcard_import')
      if (everything) this.facts.reexports.push({ from: module.text, name: '*', as: '*' })
      return this.import(module.text, names)
    }
    for (const { name, as } of names) this.import(name, [{ name: '*', as }])
  }

  /** `@router.get("/path")`, and `@app.route("/path", methods=["POST"])`. */
  private routesOf(node: Node, handler: string | undefined): Omit<CodeFacts['routes'][number], 'at'>[] {
    return childrenOf(node).flatMap((decorator) => {
      const call = decorator.type === 'decorator' ? childrenOf(decorator)[0] : null
      const callee = call?.type === 'call' ? call.childForFieldName('function') : null
      if (callee?.type !== 'attribute' || !handler) return []
      const on = callee.childForFieldName('object')!.text
      const name = callee.childForFieldName('attribute')!.text
      const given = childrenOf(call!.childForFieldName('arguments')!)
      const path = literalOf(given[0])
      if (path === null || !APPS.test(on)) return []
      if (METHODS.includes(name)) return [{ method: name.toUpperCase(), path, handlers: [handler] }]
      if (name !== 'route') return []
      const methods = given.find((argument) => argument.childForFieldName('name')?.text === 'methods')
      const said = [...(methods?.text.matchAll(/["'](\w+)["']/g) ?? [])].map((match) => match[1]!.toUpperCase())
      return (said.length > 0 ? said : ['GET']).map((method) => ({ method, path, handlers: [handler] }))
    })
  }

  private inside(node: Node, at: number | null): void {
    switch (node.type) {
      case 'import_statement':
      case 'import_from_statement':
        // Inside of a function, to load it late.
        return this.importOf(node)
      case 'call': {
        const callee = node.childForFieldName('function')!
        if (callee.type === 'identifier') this.call(callee.text, null, at)
        else if (callee.type === 'attribute') {
          const object = callee.childForFieldName('object')!.text
          const on = object === 'self' || object === 'cls' ? 'this' : /^[\w.]+$/.test(object) ? object : '?'
          this.call(callee.childForFieldName('attribute')!.text, on, at)
        }
        for (const child of childrenOf(node)) if (child.type !== 'identifier') this.inside(child, at)
        return
      }
      case 'identifier':
        return this.use(node.text, at)
      default:
        for (const child of childrenOf(node)) this.inside(child, at)
    }
  }
}

// SQL.

/** Only the names of new tables. The dialects differ too much for more. */
function tablesOfSql(text: string): SymbolRead[] {
  const pattern =
    /\bcreate\s+(?:temp(?:orary)?\s+|unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?((?:["`[]?\w+["`\]]?\.)?["`[]?\w+["`\]]?)/gi
  let line = 1
  let counted = 0
  const lineAt = (index: number) => {
    for (; counted < index; counted++) if (text.charCodeAt(counted) === 10) line++
    return line
  }
  return [...text.matchAll(pattern)].map((match) => {
    const startLine = lineAt(match.index)
    const end = text.indexOf(';', match.index)
    const statement = text.slice(match.index, end < 0 ? undefined : end)
    const name = match[1]!
      .split('.')
      .at(-1)!
      .replace(/["`[\]]/g, '')
    const endLine = startLine + (statement.trimEnd().match(/\n/g)?.length ?? 0)
    return { name, container: null, kind: 'table', signature: shorten(statement), exported: true, startLine, endLine }
  })
}

// Pieces.

const sizeOf = (text: string) => text.replace(/\s+/g, '').length

/** Cuts along the syntax tree: what stands next to each other is joined until the limit, and what is too big is opened. */
function piecesOf(root: Node, text: string): PieceRead[] {
  const lines = text.split('\n')
  const starts: number[] = []
  // How many characters come before each place, without spaces, so that no part of the text is counted twice.
  const before = new Uint32Array(text.length + 1)
  for (let i = 0; i < text.length; i++) before[i + 1] = before[i]! + (/\s/.test(text[i]!) ? 0 : 1)
  const open = (node: Node): void => {
    let size = 0
    for (const child of childrenOf(node)) {
      const own = before[child.endIndex]! - before[child.startIndex]!
      if (own > PIECE_MAX && child.namedChildCount > 0) {
        starts.push(lineOf(child))
        open(child)
        size = PIECE_MAX
      } else if (size === 0 || size + own > PIECE_MAX) {
        starts.push(lineOf(child))
        size = own
      } else size += own
    }
  }
  open(root)
  return cut(
    lines,
    [...new Set(starts)].sort((a, b) => a - b),
  )
}

/** Text without a grammar is cut before a line that starts a paragraph, as far as there is one. */
function piecesOfText(text: string): PieceRead[] {
  const lines = text.split('\n')
  const starts = lines.flatMap((line, i) =>
    line.trim() !== '' && (i === 0 || lines[i - 1]!.trim() === '') ? [i + 1] : [],
  )
  return cut(lines, starts)
}

/** The pieces that start at these lines. Small ones are joined, and long ones without a better place are cut at lines. */
function cut(lines: string[], starts: number[]): PieceRead[] {
  const sizes = lines.map(sizeOf)
  const sizeFrom = (from: number, to: number) => sizes.slice(from - 1, to).reduce((sum, size) => sum + size, 0)
  const parts: { startLine: number; endLine: number; size: number }[] = []
  const all = starts[0] === 1 ? starts : [1, ...starts]
  for (const [i, startLine] of all.entries()) {
    const endLine = (all[i + 1] ?? lines.length + 1) - 1
    let from = startLine
    let size = 0
    for (let line = startLine; line <= endLine; line++) {
      if (size > 0 && size + sizes[line - 1]! > PIECE_MAX * 1.25) {
        parts.push({ startLine: from, endLine: line - 1, size })
        from = line
        size = 0
      }
      size += sizes[line - 1]!
    }
    if (from <= endLine) parts.push({ startLine: from, endLine, size: sizeFrom(from, endLine) })
  }
  const pieces: typeof parts = []
  for (const part of parts) {
    const last = pieces.at(-1)
    if (last && (last.size < PIECE_MIN || part.size < PIECE_MIN) && last.size + part.size <= PIECE_MAX) {
      last.endLine = part.endLine
      last.size += part.size
    } else pieces.push({ ...part })
  }
  return pieces.flatMap(({ startLine, endLine, size }) => {
    if (size === 0) return []
    let [from, to] = [startLine, endLine]
    while (sizes[from - 1] === 0) from++
    while (sizes[to - 1] === 0) to--
    return [{ startLine: from, endLine: to }]
  })
}
