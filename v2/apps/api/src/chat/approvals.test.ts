import { expect, it } from 'vitest'
import { chatClientOf } from '../audit/record.js'
import { approvalKey, isSignedBy, signCard, type SignedCall } from './approvals.js'

const key = approvalKey('secret')
const call: SignedCall = {
  sessionId: 's',
  userId: 'u',
  callId: 'c',
  arguments: '{"number":1}',
  card: {
    tool: 'delete_task',
    label: 'Delete a task',
    assistant: 'stories',
    projectId: 'p',
    projectKey: 'DEMO',
    expiresAt: '2027-01-01T00:00:00.000Z',
    status: 'pending',
  },
}

it('accepts its own signature, also after a restart with the same secret', () => {
  expect(isSignedBy(key, call, signCard(key, call))).toBe(true)
  expect(isSignedBy(approvalKey('secret'), call, signCard(key, call))).toBe(true)
})

it.each<[string, SignedCall]>([
  ['session', { ...call, sessionId: 'other' }],
  ['person', { ...call, userId: 'other' }],
  ['call', { ...call, callId: 'other' }],
  ['arguments', { ...call, arguments: '{"number":2}' }],
  ['tool', { ...call, card: { ...call.card, tool: 'update_task' } }],
  ['assistant', { ...call, card: { ...call.card, assistant: 'runs' } }],
  ['project', { ...call, card: { ...call.card, projectId: 'other' } }],
  ['expiry', { ...call, card: { ...call.card, expiresAt: '2028-01-01T00:00:00.000Z' } }],
])('refuses a signature for another %s', (_what, other) => {
  expect(isSignedBy(key, other, signCard(key, call))).toBe(false)
})

it('refuses another key and anything that is not a signature', () => {
  expect(isSignedBy(approvalKey('other'), call, signCard(key, call))).toBe(false)
  expect(isSignedBy(approvalKey(null), call, signCard(approvalKey(null), call))).toBe(false)
  for (const text of ['', 'x', signCard(key, call).slice(1)]) expect(isSignedBy(key, call, text)).toBe(false)
})

it('records the client with the chat', () => {
  expect(chatClientOf({ authMethod: 'session' })).toBe('web:chat')
  expect(chatClientOf({ authMethod: 'token', client: 'extension' })).toBe('extension:chat')
  expect(chatClientOf({ authMethod: 'token' })).toBe('api:chat')
  expect(chatClientOf({ authMethod: 'session', client: 'web:chat' })).toBe('web:chat')
})
