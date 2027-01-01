import { describe, expect, it } from 'vitest'
import {
  AppendChatMessageSchema,
  CHAT_ASSISTANTS,
  CHAT_ROLES,
  CreateChatSessionInputSchema,
  DRAFT_KINDS,
  DRAFT_SCHEMAS,
  UpdateChatSessionInputSchema,
} from '@adlc/contracts'

describe('chat value lists', () => {
  it('hold the agreed values', () => {
    expect(CHAT_ROLES).toEqual(['user', 'assistant', 'tool'])
    expect(CHAT_ASSISTANTS).toEqual([
      'default',
      'workflows',
      'projects',
      'agents',
      'skills',
      'stories',
      'memory',
      'runs',
      'portfolio',
      'repos',
    ])
  })
})

describe('session input', () => {
  it('starts a general chat with the default model', () => {
    expect(CreateChatSessionInputSchema.parse({})).toEqual({
      title: 'New chat',
      assistant: 'default',
      projectId: null,
      model: null,
      mode: 'normal',
      attachments: [],
      selectTools: true,
    })
  })

  it('takes each attachment once, and one agent', () => {
    const attach = (...attachments: object[]) => UpdateChatSessionInputSchema.safeParse({ attachments }).success
    const [agent, skill] = [
      { kind: 'agent', id: 'a' },
      { kind: 'skill', id: 'a' },
    ]
    expect(attach(agent, skill)).toBe(true)
    expect(attach(skill, skill)).toBe(false)
    expect(attach(agent, { kind: 'agent', id: 'b' })).toBe(false)
    expect(attach(...Array.from({ length: 21 }, (_, i) => ({ kind: 'skill', id: `${i}` })))).toBe(false)
  })

  it('refuses an unknown assistant, an empty title and unknown fields', () => {
    expect(CreateChatSessionInputSchema.safeParse({ assistant: 'other' }).success).toBe(false)
    expect(CreateChatSessionInputSchema.safeParse({ title: '  ' }).success).toBe(false)
    expect(UpdateChatSessionInputSchema.safeParse({ userId: 'x' }).success).toBe(false)
  })
})

describe('message input', () => {
  const call = { id: 'call_1', name: 'search', arguments: '{}' }

  it('takes a user, assistant and tool message', () => {
    for (const message of [
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: '', toolCalls: [call] },
      { role: 'tool', content: '[]', toolCallId: 'call_1' },
    ]) {
      expect(AppendChatMessageSchema.parse(message)).toEqual(message)
    }
  })

  it('keeps tool calls on assistant messages and call ids on tool messages', () => {
    expect(AppendChatMessageSchema.safeParse({ role: 'user', content: '', toolCalls: [call] }).success).toBe(false)
    expect(AppendChatMessageSchema.safeParse({ role: 'tool', content: '' }).success).toBe(false)
    expect(AppendChatMessageSchema.safeParse({ role: 'system', content: '' }).success).toBe(false)
  })
})

describe('drafts', () => {
  it('have a schema for every kind', () => {
    expect(Object.keys(DRAFT_SCHEMAS)).toEqual([...DRAFT_KINDS])
  })

  it('hold stories with their tasks', () => {
    const { stories } = DRAFT_SCHEMAS.stories.parse({ stories: [{ title: 'One', tasks: [{ title: 'Test' }] }] })
    expect(stories).toMatchObject([{ title: 'One', status: 'draft', tasks: [{ title: 'Test', description: '' }] }])
    expect(DRAFT_SCHEMAS.stories.safeParse({ stories: [] }).success).toBe(false)
  })
})
