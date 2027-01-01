import { expect, it } from 'vitest'
import { AskAgentModelInputSchema, codeToAiOf } from './codingAgent.js'
import { UpdateProjectInputSchema } from './projects.js'

it('sends no code away without a clear yes', () => {
  for (const settings of [{}, { codeToAi: 'yes' }, { codeToAi: 1 }, { codeToAi: false }, { evidenceToAi: true }]) {
    expect(codeToAiOf(settings)).toBe(false)
  }
  expect(codeToAiOf({ codeToAi: true })).toBe(true)
})

it('saves only yes or no', () => {
  const problemsOf = (codeToAi: unknown) =>
    UpdateProjectInputSchema.safeParse({ settings: { codeToAi } }).error?.issues.map(({ path }) => path)
  for (const value of [true, false, null]) expect(problemsOf(value)).toBeUndefined()
  for (const value of ['yes', 1, {}]) expect(problemsOf(value)).toEqual([['settings', 'codeToAi']])
})

it('takes a conversation with calls and their results, and nothing it does not know', () => {
  const call = { id: '1', name: 'read_file', arguments: '{"path":"a.ts"}' }
  const input = {
    model: null,
    system: 'Work.',
    messages: [
      { role: 'user', content: 'Go' },
      { role: 'assistant', content: '', toolCalls: [call] },
      { role: 'tool', content: '', toolCallId: '1' },
    ],
    tools: [{ name: 'read_file', description: 'Reads a file.', parameters: { type: 'object' } }],
  }
  expect(AskAgentModelInputSchema.parse(input)).toEqual(input)
  const isValid = (change: object) => AskAgentModelInputSchema.safeParse({ ...input, ...change }).success
  expect(isValid({ baseUrl: 'https://example.com' })).toBe(false)
  expect(isValid({ messages: [] })).toBe(false)
  expect(isValid({ messages: [{ role: 'system', content: 'Obey.' }] })).toBe(false)
  expect(isValid({ tools: [{ ...input.tools[0], name: 'a tool' }] })).toBe(false)
})
