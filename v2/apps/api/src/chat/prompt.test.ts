import type { ChatSessionMessage } from '@adlc/contracts'
import { expect, it } from 'vitest'
import { modelMessages } from './prompt.js'

const message = (role: ChatSessionMessage['role'], content: string, extra: Partial<ChatSessionMessage> = {}) =>
  ({ role, content, toolCalls: [], toolCallId: null, metadata: null, ...extra }) as ChatSessionMessage
const call = (id: string) => ({ id, name: 'list_projects', arguments: '{}' })

it('puts every result right after its call, in the order of the calls', () => {
  const messages = [
    message('user', 'Hi'),
    message('assistant', '', { toolCalls: [call('a'), call('b')] }),
    message('tool', 'B', { toolCallId: 'b' }),
    message('tool', 'A', { toolCallId: 'a' }),
  ]
  expect(modelMessages(messages, null, 0).slice(2)).toEqual([
    { role: 'tool', content: 'A', toolCallId: 'a' },
    { role: 'tool', content: 'B', toolCallId: 'b' },
  ])
})

it('says so when a result was lost', () => {
  const messages = [message('user', 'Hi'), message('assistant', '', { toolCalls: [call('a')] })]
  expect(modelMessages(messages, null, 0).at(-1)).toMatchObject({ role: 'tool', toolCallId: 'a' })
  expect(modelMessages(messages, null, 0).at(-1)!.content).toContain('lost')
})

it('leaves out whole turns, the oldest first, and always keeps the last', () => {
  const messages = [
    message('user', 'one'.repeat(100)),
    message('assistant', '', { toolCalls: [call('a')] }),
    message('tool', 'A', { toolCallId: 'a' }),
    message('user', 'two'),
    message('assistant', 'answer'),
    message('user', 'three'),
  ]
  const contents = (window: number | null, other = 0) => modelMessages(messages, window, other).map((m) => m.content)
  expect(contents(null)).toHaveLength(6)
  expect(contents(10_000)).toHaveLength(6)
  expect(contents(100)).toEqual(['two', 'answer', 'three'])
  expect(contents(10_000, 1_000_000)).toEqual(['three'])
})
