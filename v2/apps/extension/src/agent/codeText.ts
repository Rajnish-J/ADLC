// Finds declarations and imports in the text of languages without a parser here. It goes line by line, so it can miss
// something or take a comment for code. Whoever shows its results has to say so.

export interface TextSymbol {
  name: string
  /** The word of the language, such as `func` or `struct`. */
  kind: string
  signature: string
  startLine: number
  endLine: number
}

const CODE =
  /\.(go|rs|java|kts?|scala|groovy|cs|fs|vb|c|h|cc|cpp|cxx|hh|hpp|m|mm|rb|php|swift|dart|lua|pl|pm|r|jl|ex|exs|erl|hs|clj|sh|bash|zsh|ps1|psm1|vue|svelte|graphql|gql|proto|tf|[cm]?[jt]sx?|pyi?)$/i
/** Whether a file is code, by its ending. */
export const isCode = (path: string) => CODE.test(path)

const MODIFIERS =
  '(?:(?:public|private|protected|internal|static|final|abstract|sealed|async|export|pub(?:\\([^)]*\\))?|open|override|virtual|inline|unsafe|extern|partial|default|data|case|const|suspend|local)\\s+)'
/** `func (s *Server) Run(`, `pub struct Point`, `class Box`. */
const NAMED = new RegExp(
  `^\\s*${MODIFIERS}*(func|function|fun|fn|def|defp|class|struct|enum|interface|trait|impl|type|module|defmodule|namespace|record|protocol|object|extension|message|service|sub)\\s+(?:\\([^)]*\\)\\s*)?([A-Za-z_][\\w$.]*[?!]?)`,
  'i',
)
/** `public List<Item> find(`, which has no word for it. */
const TYPED = new RegExp(`^\\s*${MODIFIERS}+(?:[\\w<>\\[\\],.?*&]+\\s+)?[*&]?([A-Za-z_]\\w*)\\s*\\([^;]*$`)
/** `static int *find(char *name)` in C, at the start of a line. */
const PLAIN = /^(?:[A-Za-z_][\w<>:,*&]*\s+)+[*&]*([A-Za-z_][\w:~]*)\s*\([^;]*$/
/** `deploy() {` in a shell. */
const SHELL = /^\s*([A-Za-z_][\w-]*)\s*\(\)\s*\{?\s*$/
const KEYWORD =
  /^(if|for|while|switch|return|else|catch|new|throw|await|do|case|using|lock|foreach|elseif|elif|and|or|not)$/
const COMMENT = /^\s*(\/\/|\/\*|\*|#(?!\[)|--|;)/
const SIGNATURE_MAX = 200

const indentOf = (line: string) => /^\s*/.exec(line)![0].replaceAll('\t', '    ').length
const isBlank = (line: string) => line.trim() === ''

/** The last line of what starts here: up to the next line that is not indented further, with what closes it. */
function endOf(lines: readonly string[], start: number): number {
  const indent = indentOf(lines[start]!)
  let last = start
  for (let at = start + 1; at < lines.length; at++) {
    const line = lines[at]!
    if (isBlank(line)) continue
    if (indentOf(line) > indent) last = at
    // What opens the body, or goes on with the head.
    else if (last === start && /^\s*[{)]/.test(line)) last = at
    else return /^\s*([})\]]|end\b|fi\b|done\b)/.test(line) ? at : last
  }
  return last
}

export function symbolsInText(path: string, lines: readonly string[]): TextSymbol[] {
  if (/\.(md|mdx|markdown)$/i.test(path)) return headings(lines)
  if (!isCode(path)) return []
  return lines.flatMap((line, at) => {
    if (COMMENT.test(line)) return []
    const named = NAMED.exec(line)
    const name = named?.[2] ?? (TYPED.exec(line) ?? SHELL.exec(line) ?? PLAIN.exec(line))?.[1]
    if (!name || KEYWORD.test(name) || (!named && KEYWORD.test(line.trim().split(/\W/)[0]!))) return []
    const kind = named?.[1]!.toLowerCase() ?? 'function'
    return [{ name, kind, signature: shortened(line), startLine: at + 1, endLine: endOf(lines, at) + 1 }]
  })
}

/** A section goes up to the next heading of the same level or a higher one. */
function headings(lines: readonly string[]): TextSymbol[] {
  const found: { name: string; level: number; at: number }[] = []
  let fence: string | null = null
  for (const [at, line] of lines.entries()) {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1]
    if (mark && (fence === null || fence === mark)) fence = fence === null ? mark : null
    const heading = fence === null ? /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line) : null
    if (heading) found.push({ name: heading[2]!, level: heading[1]!.length, at })
  }
  return found.map(({ name, level, at }, i) => {
    const next = found.slice(i + 1).find((other) => other.level <= level)
    const signature = shortened(lines[at]!)
    return { name, kind: 'heading', signature, startLine: at + 1, endLine: next?.at ?? lines.length }
  })
}

const IMPORT =
  /^\s*(?:import|from|use|using|include|require|require_once|require_relative|include_once|load|source|open|alias|#\s*(?:include|import)|@?import|extern crate|mod)\b/

export const shortened = (text: string, most = SIGNATURE_MAX) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > most ? `${line.slice(0, most)}...` : line
}

/** Lines that look like an import. In Go they can also stand in a block. */
export function importsInText(path: string, lines: readonly string[]): { line: number; text: string }[] {
  if (!isCode(path)) return []
  let inBlock = false
  return lines.flatMap((line, at) => {
    if (/^\s*import\s*\(\s*$/.test(line)) {
      inBlock = true
      return []
    }
    if (inBlock && /^\s*\)/.test(line)) inBlock = false
    const isImport = inBlock ? /"[^"]+"/.test(line) : IMPORT.test(line)
    return isImport ? [{ line: at + 1, text: shortened(line) }] : []
  })
}
