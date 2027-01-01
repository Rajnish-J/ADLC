// Whether a file or a command is one that a rule is about. The orchestrator decides about files with the same rules, in
// services/orchestrator/app/policies/paths.py. Both are tested with tests/policy-cases.json.
import { isStricter, type Overruled, type PolicyRule } from './policies.js'

// Without regular expressions: many stars in a pattern would make them slow.

/** `*` stands for any part of the name. */
function matchesName(pattern: string, name: string): boolean {
  let [at, star, retry] = [0, -1, 0]
  for (let i = 0; i < name.length;) {
    if (pattern[at] === '*') {
      star = at++
      retry = i
    } else if (at < pattern.length && pattern[at] === name[i]) {
      at++
      i++
    } else if (star >= 0) {
      at = star + 1
      i = ++retry
    } else return false
  }
  while (pattern[at] === '*') at++
  return at === pattern.length
}

/** On some computers "é" is one character in a path and on others two. */
const plain = (path: string) => path.normalize('NFC').toLowerCase()

/** Whether a pattern of PathPatternSchema is about a path from the root of the repository. */
export function matchesPath(pattern: string, path: string): boolean {
  const isFolder = pattern.endsWith('/')
  const wanted = plain(pattern).split('/').filter(Boolean)
  const parts = plain(path).split('/')
  // A name without a place can be in any folder.
  if (wanted.length === 1 && wanted[0] !== '**') wanted.unshift('**')
  // The places in the path that the pattern can have reached.
  let reached = new Set([0])
  for (const part of wanted) {
    const next = new Set<number>()
    for (const at of reached) {
      if (part === '**') for (let to = at; to <= parts.length; to++) next.add(to)
      else if (at < parts.length && matchesName(part, parts[at]!)) next.add(at + 1)
    }
    reached = next
  }
  // What is left of the path is inside the folder that the pattern names.
  return [...reached].some((at) => at < parts.length || !isFolder)
}

const isOption = (word: string) => /^--?[A-Za-z]/.test(word)
/** They run the command that comes after them. */
const RUNNERS = new Set(['sudo', 'env', 'command', 'nohup', 'time', 'exec', 'xargs', 'nice', 'doas'])
/** They run the text that they are given. */
export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'eval', 'cmd', 'powershell', 'pwsh'])

/** The commands in a line of a shell, each as its words without quotes. */
export function commandsIn(line: string): string[][] {
  const commands: string[][] = []
  let words: string[] = []
  let word: string | null = null
  const endWord = () => {
    if (word !== null) words.push(word)
    word = null
  }
  const endCommand = () => {
    endWord()
    if (words.length > 0) commands.push(words)
    words = []
  }
  for (let at = 0; at < line.length; at++) {
    const letter = line[at]!
    if (letter === "'" || letter === '"') {
      const end = line.indexOf(letter, at + 1)
      const text = line.slice(at + 1, end < 0 ? undefined : end)
      word = (word ?? '') + text
      // A command in a command runs in double quotes too.
      if (letter === '"')
        for (const [, inner, old] of text.matchAll(/\$\(([^)]*)|`([^`]*)/g))
          commands.push(...commandsIn(inner ?? old ?? ''))
      at = end < 0 ? line.length : end
    } else if (letter === '\\' && at + 1 < line.length) {
      // At the end of a line, it only makes the line go on. In a path of Windows, it is a part of it.
      const next = line[++at]!
      if (next !== '\n' && next !== '\r') word = (word ?? '') + (/[\w.]/.test(next) ? `\\${next}` : next)
    } else if (/[;&|()`\n{}]/.test(letter)) endCommand()
    else if (/\s/.test(letter)) endWord()
    else word = (word ?? '') + letter
  }
  endCommand()
  return commands
}

/** The name of a program without its folder and ending. */
export const programOf = (word: string) =>
  word
    .replace(/^.*[\\/]/, '')
    .replace(/\.(exe|cmd|bat|ps1)$/i, '')
    .toLowerCase()

/** Without what only runs it or sets a variable for it. */
function bare(words: string[]): string[] {
  let at = 0
  while (at < words.length) {
    const word = words[at]!
    if (/^\w+=/.test(word)) at++
    else if (RUNNERS.has(programOf(word))) {
      at++
      while (at < words.length && isOption(words[at]!)) at++
    } else break
  }
  return words.slice(at)
}

/**
 * Whether a line of a shell runs a command that a rule names. `git push --force` is also in
 * `cd web && git push origin main --force`: the program is the same, and the other words come in this order. A help and
 * not a wall: a program can run anything without saying it.
 */
export function matchesCommand(rule: string, line: string, depth = 0): boolean {
  const [wanted] = commandsIn(rule)
  if (!wanted) return false
  return commandsIn(line).some((found) => {
    const words = bare(found)
    const [program = '', ...rest] = words
    if (depth < 3 && SHELLS.has(programOf(program))) {
      const inner = programOf(program) === 'eval' ? rest.join(' ') : rest.filter((word) => /\s/.test(word)).join('\n')
      if (inner && matchesCommand(rule, inner, depth + 1)) return true
    }
    if (!matchesName(programOf(wanted[0]!), programOf(program))) return false
    let at = 0
    return wanted.slice(1).every((word) => {
      while (at < rest.length) {
        const given = rest[at++]!
        if (matchesName(word, given) || (word.startsWith('--') && given.startsWith(`${word}=`))) return true
      }
      return false
    })
  })
}

/** Whether every file of a pattern is one of the other pattern too. False when that is not certain. */
function isInside(pattern: string, other: string): boolean {
  const [mine, theirs] = [pattern, other].map((one) => plain(one).replace(/\/$/, '')) as [string, string]
  const isFolder = pattern.endsWith('/')
  if (mine === theirs) return isFolder || !other.endsWith('/')
  if (theirs.includes('*')) return false
  if (theirs.includes('/')) return mine.startsWith(`${theirs}/`)
  const folders = mine.split('/')
  return (isFolder ? folders : folders.slice(0, -1)).includes(theirs)
}

/** The values of a rule of a person that a rule of the project covers already. */
function covered(mine: PolicyRule, theirs: PolicyRule): string[] {
  if (mine.kind === 'protected_paths' && theirs.kind === mine.kind) {
    return mine.paths.filter((path) => theirs.paths.some((other) => isInside(path, other)))
  }
  if (mine.kind === 'commands' && theirs.kind === mine.kind) {
    return mine.commands.filter((command) => theirs.commands.some((other) => matchesCommand(other, command)))
  }
  if (mine.kind === 'required_checks' && theirs.kind === mine.kind) {
    return mine.checks.filter((check) => theirs.checks.includes(check))
  }
  if (mine.kind === 'size' && theirs.kind === mine.kind) {
    return theirs.maxFiles <= mine.maxFiles ? [String(mine.maxFiles)] : []
  }
  return mine.kind === theirs.kind ? [mine.kind] : []
}

const valuesOf = (rule: PolicyRule): string[] => {
  if (rule.kind === 'protected_paths') return rule.paths
  if (rule.kind === 'commands') return rule.commands
  if (rule.kind === 'required_checks') return rule.checks
  return [rule.kind === 'size' ? String(rule.maxFiles) : rule.kind]
}

/** What of the rules of a person has no effect, because the project is as strict or stricter. A rule can only add. */
export function overruled(mine: readonly PolicyRule[], project: readonly PolicyRule[]): Overruled[] {
  return mine.flatMap((rule) => {
    const stronger = project.filter((other) => !isStricter(rule.effect, other.effect))
    const found = new Set(stronger.flatMap((other) => covered(rule, other)))
    const all = valuesOf(rule)
    const values = all.filter((value) => found.has(value))
    if (values.length === 0) return []
    const isWhole = values.length === all.length
    const isList = rule.kind === 'protected_paths' || rule.kind === 'commands'
    return [
      {
        ruleId: rule.id,
        values,
        isWhole,
        reason: isWhole
          ? 'This rule changes nothing: the project has one that is as strict or stricter. Your rules can only add.'
          : `The project is as strict or stricter about ${isList ? values.join(', ') : 'a part of it'}. Your rule only ` +
            'adds the rest.',
      },
    ]
  })
}
