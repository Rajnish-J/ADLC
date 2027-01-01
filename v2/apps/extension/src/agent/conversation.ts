// What the coding agent and the model said. An answer with calls is only added together with the results, so it can be
// sent at any time: providers refuse a call without a result.
import { cutMiddle, type AgentMessage, type AgentToolCall } from '@adlc/contracts'

const LEFT_OUT = 'Left out to save room. Call the tool again if you still need it.'
const STEPS_LEFT_OUT = '\n\n(Earlier steps were left out here to save room. What they changed is still in the files.)'
/** The latest answers are not touched while there is another way. */
const KEPT_ANSWERS = 4
const SHORT = 200
/** How much is left after shortening. Less would make the next one come soon, and each makes the provider read it all again. */
const SHARE_KEPT = 0.6
/** Nothing is cut to less than this. */
const LEAST = 1_000

const sizeOf = (message: AgentMessage) => JSON.stringify(message).length
const total = (messages: readonly AgentMessage[]) => messages.reduce((sum, message) => sum + sizeOf(message), 0)

/** One thing the person said, or an answer with the results of its calls. */
type Unit = AgentMessage[]

function unitsOf(messages: readonly AgentMessage[]): Unit[] {
  const units: Unit[] = []
  for (const message of messages) {
    if (message.role === 'tool') units.at(-1)!.push(message)
    else units.push([message])
  }
  return units
}

/** The long texts in the arguments of a call, such as a whole file. What is left is still JSON. */
function shortArguments(json: string): string {
  const short = (value: unknown): unknown => {
    if (typeof value === 'string') return value.length > SHORT ? `${value.slice(0, SHORT)}... (left out)` : value
    if (Array.isArray(value)) return value.map(short)
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, short(inner)]))
  }
  return json.length > SHORT ? JSON.stringify(short(JSON.parse(json))) : json
}

function shortMessage(message: AgentMessage): AgentMessage {
  if (message.role === 'tool') return message.content.length > SHORT ? { ...message, content: LEFT_OUT } : message
  if (message.role === 'user' || !message.toolCalls) return message
  const toolCalls = message.toolCalls.map((call) => ({ ...call, arguments: shortArguments(call.arguments) }))
  return { ...message, toolCalls }
}

export class Conversation {
  private list: AgentMessage[] = []

  get messages(): readonly AgentMessage[] {
    return this.list
  }

  /** The person says something. After a request that failed it joins what they said before. */
  say(text: string): void {
    const last = this.list.at(-1)
    if (last?.role === 'user') this.list[this.list.length - 1] = { role: 'user', content: `${last.content}\n\n${text}` }
    else this.list.push({ role: 'user', content: text })
  }

  /** An answer of the model, with one result for each of its calls, in the same order. */
  answer(content: string, calls: readonly AgentToolCall[] = [], results: readonly string[] = []): void {
    this.list.push(
      { role: 'assistant', content, ...(calls.length > 0 ? { toolCalls: [...calls] } : {}) },
      ...calls.map(({ id }, at): AgentMessage => ({ role: 'tool', content: results[at] ?? '', toolCallId: id })),
    )
  }

  /**
   * Shortens it to fit into so many characters, the oldest first. What the person said stays. False when that is not
   * enough.
   */
  fit(room: number): boolean {
    if (total(this.list) <= room) return true
    const target = room * SHARE_KEPT
    let units = unitsOf(this.list)
    const isLarge = () => total(units.flat()) > target

    const answers = units.filter(([first]) => first!.role === 'assistant')
    const old = new Set(answers.slice(0, -KEPT_ANSWERS))
    for (const [at, unit] of units.entries()) {
      if (!isLarge()) break
      if (old.has(unit)) units[at] = unit.map(shortMessage)
    }

    if (isLarge()) {
      const last = answers.slice(-KEPT_ANSWERS)
      const kept: Unit[] = []
      let size = total(units.flat())
      for (const unit of units) {
        if (size > target && unit[0]!.role === 'assistant' && !last.includes(unit)) size -= total(unit)
        else kept.push(unit)
      }
      if (kept.length < units.length) units = withNote(kept)
    }

    this.list = joined(units.flat())
    // The last resort: the longest texts lose their middle, until it fits.
    while (total(this.list) > room) {
      const [at, longest] = this.list.reduce<[number, AgentMessage]>(
        (best, message, index) => (message.content.length > best[1].content.length ? [index, message] : best),
        [0, this.list[0]!],
      )
      // The note about what is missing takes some room too, so a text near the limit would not get shorter.
      if (longest.content.length <= 2 * LEAST) return false
      const { text } = cutMiddle(longest.content, Math.floor(longest.content.length / 2))
      this.list[at] = { ...longest, content: text }
    }
    return true
  }
}

/** Says at the start that something is missing. */
function withNote(units: Unit[]): Unit[] {
  const [[first] = [], ...rest] = units
  if (first?.role !== 'user' || first.content.endsWith(STEPS_LEFT_OUT)) return units
  return [[{ ...first, content: first.content + STEPS_LEFT_OUT }], ...rest]
}

/** Two things the person said follow each other when the answer between them is gone. Not every provider takes that. */
function joined(messages: AgentMessage[]): AgentMessage[] {
  const list: AgentMessage[] = []
  for (const message of messages) {
    const last = list.at(-1)
    if (message.role === 'user' && last?.role === 'user') {
      list[list.length - 1] = { role: 'user', content: `${last.content}\n\n${message.content}` }
    } else list.push(message)
  }
  return list
}
