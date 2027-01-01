import type { AgentMessage } from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import { Conversation } from './conversation.js'

const call = (id: string, args: object = { path: id }) => ({ id, name: 'read_file', arguments: JSON.stringify(args) })
const sizeOf = (messages: readonly AgentMessage[]) =>
  messages.reduce((sum, message) => sum + JSON.stringify(message).length, 0)

/** Every call has its one result right after it, and no result is alone. */
function expectPairs(messages: readonly AgentMessage[]) {
  let waiting: string[] = []
  for (const message of messages) {
    if (message.role === 'tool') expect(message.toolCallId).toBe(waiting.shift())
    else {
      expect(waiting).toEqual([])
      if (message.role === 'assistant') waiting = (message.toolCalls ?? []).map(({ id }) => id)
    }
  }
  expect(waiting).toEqual([])
}

/** A task with so many steps, each with two calls. */
function longWork(steps: number, resultLength: number) {
  const conversation = new Conversation()
  conversation.say('Fix the login.')
  for (let i = 0; i < steps; i++) {
    const calls = [call(`${i}a`), call(`${i}b`, { path: 'x.ts', content: 'y'.repeat(500) })]
    conversation.answer(`Step ${i}`, calls, [`${i}`.padEnd(resultLength, '.'), 'ok'])
  }
  return conversation
}

it('keeps what the person said when nothing answered', () => {
  const conversation = new Conversation()
  conversation.say('Fix the login.')
  conversation.say('And the logout.')
  expect(conversation.messages).toEqual([{ role: 'user', content: 'Fix the login.\n\nAnd the logout.' }])
})

describe('a conversation that gets too long', () => {
  it('is left alone while it fits', () => {
    const conversation = longWork(3, 100)
    const before = [...conversation.messages]
    expect(conversation.fit(sizeOf(before))).toBe(true)
    expect(conversation.messages).toEqual(before)
  })

  it('first loses old results, and keeps the latest ones', () => {
    const conversation = longWork(12, 2_000)
    expect(conversation.fit(30_000)).toBe(true)
    const { messages } = conversation
    expectPairs(messages)
    expect(sizeOf(messages)).toBeLessThanOrEqual(30_000)
    expect(messages).toHaveLength(37)
    expect(messages[0]).toEqual({ role: 'user', content: 'Fix the login.' })
    const results = messages.flatMap((message) => (message.role === 'tool' ? [message.content] : []))
    expect(results[0]).toContain('Left out')
    expect(results.at(-2)).toHaveLength(2_000)
    for (const message of messages) {
      if (message.role !== 'assistant') continue
      for (const { arguments: args } of message.toolCalls!) expect(() => JSON.parse(args)).not.toThrow()
    }
  })

  it('then loses old steps, and says so once', () => {
    const conversation = longWork(200, 300)
    for (const room of [15_000, 8_000]) {
      expect(conversation.fit(room)).toBe(true)
      expectPairs(conversation.messages)
      expect(sizeOf(conversation.messages)).toBeLessThanOrEqual(room)
    }
    const [first, next] = conversation.messages
    expect(first!.content).toMatch(/^Fix the login\./)
    expect(first!.content.match(/Earlier steps were left out/g)).toHaveLength(1)
    expect(next!.role).toBe('assistant')
    expect(conversation.messages.at(-1)).toMatchObject({ toolCallId: '199b' })
  })

  it('keeps everything the person said, also when the steps between are gone', () => {
    const conversation = longWork(30, 300)
    conversation.say('Use the new form.')
    for (let i = 0; i < 6; i++) conversation.answer('', [call(`n${i}`)], ['.'.repeat(300)])
    expect(conversation.fit(4_000)).toBe(true)
    const said = conversation.messages.filter(({ role }) => role === 'user').map(({ content }) => content)
    expect(said.join()).toMatch(/Fix the login[\s\S]+Use the new form/)
    expectPairs(conversation.messages)
  })

  it('cuts the latest results in the middle when nothing else is left', () => {
    const conversation = longWork(1, 50_000)
    expect(conversation.fit(10_000)).toBe(true)
    expect(sizeOf(conversation.messages)).toBeLessThanOrEqual(10_000)
    expectPairs(conversation.messages)
    expect(conversation.fit(500)).toBe(false)
  })
})
