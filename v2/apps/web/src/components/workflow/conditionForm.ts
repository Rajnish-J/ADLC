// The form for the predicate of a condition, without React: reads the text into rows and groups, and writes them back.
// The orchestrator decides what a predicate means (app/workflows/conditions.py). Text that the form cannot show gives
// null and stays text. tests/condition-cases.json is run against both.

export type Operator = 'true' | 'false' | '=' | '<>' | '<' | '<=' | '>' | '>='

export interface TestValue {
  type: 'text' | 'number' | 'boolean' | 'variable'
  text: string
}

export interface ConditionTest {
  kind: 'test'
  variable: string
  /** `true` and `false`: whether the variable holds. */
  operator: Operator
  /** Only there with a comparison. */
  value?: TestValue
}

export interface ConditionGroup {
  kind: 'group'
  join: 'and' | 'or'
  not: boolean
  items: ConditionItem[]
}

export type ConditionItem = ConditionTest | ConditionGroup

/** Groups inside each other that the form shows. Deeper text stays text. */
const DEEPEST = 20

const NAME = String.raw`[A-Za-z_][\w-]*(?:\.[\w-]+)*`
// The same as in conditions.py. Only these count as space there.
const SPACE = String.raw`[ \t\n\r\f\v]*`
const TOKEN = new RegExp(
  String.raw`${SPACE}(?:("(?:[^"]|"")*"|'(?:[^']|'')*')|(-?\d+(?:\.\d+)?(?![\w.]))|(${NAME})|(<>|<=|>=|[=<>()]))`,
  'y',
)
const AROUND = new RegExp(`^${SPACE}|${SPACE}$`, 'g')
const COMPARISONS: readonly string[] = ['=', '<>', '<', '<=', '>', '>=']
const KEYWORDS = ['and', 'or', 'not', 'true', 'false']

export const isVariable = (name: string) => new RegExp(`^${NAME}$`).test(name) && !KEYWORDS.includes(name.toLowerCase())

interface Token {
  kind: 'text' | 'number' | 'name' | 'symbol'
  text: string
}

function tokensOf(source: string): Token[] | null {
  const tokens: Token[] = []
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < source.length) {
    const match = TOKEN.exec(source)
    if (!match) return null
    const [, text, number, name, symbol] = match
    if (text !== undefined)
      tokens.push({ kind: 'text', text: text.slice(1, -1).replaceAll(text[0]!.repeat(2), text[0]!) })
    else if (number !== undefined) tokens.push({ kind: 'number', text: number })
    else if (name !== undefined) tokens.push({ kind: 'name', text: name })
    else tokens.push({ kind: 'symbol', text: symbol! })
  }
  return tokens
}

/** Stops reading. The caller gives null for it. */
class NotShown extends Error {}

class Reader {
  private next = 0
  private depth = 0

  constructor(private readonly tokens: Token[]) {}

  read(): ConditionItem {
    const item = this.chain('or')
    if (this.next < this.tokens.length) throw new NotShown()
    return item
  }

  private take(...wanted: string[]): string | null {
    const token = this.tokens[this.next]
    if (!token || (token.kind !== 'symbol' && token.kind !== 'name')) return null
    const text = token.text.toLowerCase()
    if (!wanted.includes(text)) return null
    this.next++
    return text
  }

  private chain(join: 'and' | 'or'): ConditionItem {
    const part = () => (join === 'or' ? this.chain('and') : this.comparison())
    const items = [part()]
    while (this.take(join)) items.push(part())
    return items.length === 1 ? items[0]! : { kind: 'group', join, not: false, items }
  }

  private comparison(): ConditionItem {
    const not = this.take('not') !== null
    if (this.take('(')) {
      const inner = this.group()
      // The form compares variables only.
      const after = this.tokens[this.next]
      if (after?.kind === 'symbol' && after.text !== ')') throw new NotShown()
      return not ? negated(inner) : inner
    }
    if (not) throw new NotShown()
    const variable = this.value()
    if (variable.type !== 'variable') throw new NotShown()
    const operator = this.take(...COMPARISONS) as Operator | null
    if (operator === null) return { kind: 'test', variable: variable.text, operator: 'true' }
    return { kind: 'test', variable: variable.text, operator, value: this.value() }
  }

  private group(): ConditionItem {
    if (++this.depth > DEEPEST) throw new NotShown()
    const inner = this.chain('or')
    if (!this.take(')')) throw new NotShown()
    this.depth--
    return inner
  }

  private value(): TestValue {
    const token = this.tokens[this.next++]
    if (!token || token.kind === 'symbol') throw new NotShown()
    if (token.kind !== 'name') return { type: token.kind, text: token.text }
    const word = token.text.toLowerCase()
    if (word === 'true' || word === 'false') return { type: 'boolean', text: word }
    if (KEYWORDS.includes(word)) throw new NotShown()
    return { type: 'variable', text: token.text }
  }
}

function negated(item: ConditionItem): ConditionItem {
  if (item.kind === 'test') {
    return item.operator === 'true'
      ? { ...item, operator: 'false' }
      : { kind: 'group', join: 'and', not: true, items: [item] }
  }
  return item.not ? { kind: 'group', join: 'and', not: true, items: [item] } : { ...item, not: true }
}

/** The rows and groups of a predicate. Null when the form cannot show it, or nobody can read it. */
export function readCondition(text: string): ConditionGroup | null {
  const tokens = tokensOf(text.replace(AROUND, '').replace(/^=/, ''))
  if (!tokens) return null
  try {
    const item = new Reader(tokens).read()
    return item.kind === 'group' ? item : { kind: 'group', join: 'and', not: false, items: [item] }
  } catch (error) {
    if (error instanceof NotShown) return null
    throw error
  }
}

function writeValue({ type, text }: TestValue): string | null {
  switch (type) {
    case 'text':
      return `"${text.replaceAll('"', '""')}"`
    case 'number':
      return /^-?\d+(\.\d+)?$/.test(text) ? text : null
    case 'boolean':
      return text === 'true' || text === 'false' ? text : null
    case 'variable':
      return isVariable(text) ? text : null
  }
}

function writeTest({ variable, operator, value }: ConditionTest): string | null {
  if (!isVariable(variable)) return null
  if (operator === 'true') return variable
  if (operator === 'false') return `Not(${variable})`
  const written = value ? writeValue(value) : null
  return written === null ? null : `${variable} ${operator} ${written}`
}

/** `inside`: it stands in another group, so it needs parentheses. */
function writeGroup({ join, not, items }: ConditionGroup, inside: boolean): string | null {
  const parts = items.flatMap((item) => (item.kind === 'test' ? writeTest(item) : writeGroup(item, true)) ?? [])
  if (parts.length === 0) return null
  const text = parts.join(join === 'and' ? ' And ' : ' Or ')
  if (not) return `Not(${text})`
  return inside ? `(${text})` : text
}

/** The predicate. Rows that are not complete are left out. Null when nothing is left. */
export function writeCondition(form: ConditionGroup): string | null {
  const text = writeGroup(form, false)
  return text === null ? null : `=${text}`
}

/** Whether every row says something. */
export const isComplete = ({ items }: ConditionGroup): boolean =>
  items.length > 0 && items.every((item) => (item.kind === 'test' ? writeTest(item) !== null : isComplete(item)))

export const blankTest = (): ConditionTest => ({ kind: 'test', variable: '', operator: 'true' })
export const blankGroup = (): ConditionGroup => ({ kind: 'group', join: 'and', not: false, items: [blankTest()] })
