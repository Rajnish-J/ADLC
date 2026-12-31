import { AI_PROVIDER_KINDS, AiModelSchema } from '@adlc/contracts'
import { expect, it } from 'vitest'
import { canChat, describeModel, MODEL_CATALOG } from './catalog.js'

it('describes every model of the catalog in full', () => {
  for (const kind of AI_PROVIDER_KINDS) {
    if (kind === 'compatible') continue
    for (const { name } of MODEL_CATALOG[kind]) {
      expect(canChat(name)).toBe(true)
      const model = AiModelSchema.parse({ id: name, ...describeModel(name, kind) })
      expect(Object.keys(model).sort()).toEqual(['contextWindow', 'description', 'id', 'label', 'price'])
    }
  }
})

it('knows a model by its dated name and without a provider, and nothing about others', () => {
  expect(describeModel('claude-haiku-5-5-20260901', 'anthropic').label).toBe('Claude Haiku 5.5')
  expect(describeModel('gpt-6-luna').label).toBe('GPT-6 Luna')
  expect(describeModel('gpt-6-luna', 'compatible').label).toBe('GPT-6 Luna')
  expect(describeModel('gpt-6-luna', 'anthropic')).toEqual({})
  expect(describeModel('my-own-model')).toEqual({})
})

it('leaves out what cannot hold a conversation', () => {
  const others = ['text-embedding-3-small', 'whisper-large-v3', 'gpt-realtime', 'omni-moderation-latest']
  expect(others.filter(canChat)).toEqual([])
  expect(['llama-3.3-70b-versatile', 'qwen/qwen3-32b'].every(canChat)).toBe(true)
})
