import type { AiModel, AiModels } from '@adlc/contracts'
import { expect, it } from 'vitest'
import { groupsOf, isMatch, nameOf, pricesFrom, problemWith } from './models.ts'

const ID = '3f0e8a52-5b7a-4c0e-9d0f-0a1b2c3d4e5f'
const provider = { id: ID, name: 'Our Claude', kind: 'anthropic' } as const
const opus: AiModel = {
  id: `${ID}/claude-opus-5-6`,
  label: 'Claude Opus 5.6',
  description: 'Strong reasoning.',
  contextWindow: 1_050_000,
  price: { input: 4, output: 20.5, checkedOn: '2026-12-31' },
  provider,
}
const ai = (models: AiModel[], defaultModel: string | null = 'plain'): AiModels => ({
  configured: true,
  models,
  defaultModel,
  contextWindow: null,
})

it('groups the models by provider, after the default one', () => {
  const groups = groupsOf(ai([{ id: 'plain' }, { id: 'vendor/other' }, { ...opus, problem: 'Refused.' }]))
  expect(groups.map(({ value, items }) => [value, items.map(({ id, label }) => [id, label])])).toEqual([
    ['Default', [[null, 'Default (plain)']]],
    [
      'This server',
      [
        ['plain', 'plain'],
        ['vendor/other', 'vendor/other'],
      ],
    ],
    ['Our Claude', [[opus.id, 'Claude Opus 5.6']]],
  ])
  expect(groups[1]!.items[0]).toEqual({ id: 'plain', label: 'plain', description: null, facts: [], problem: null })
  expect(groups[2]!.items[0]).toMatchObject({
    description: 'Strong reasoning.',
    facts: ['1.05M context', '$4 in, $20.50 out'],
    problem: 'Refused.',
  })
})

it('offers no default when there is none', () => {
  expect(groupsOf(ai([{ ...opus, problem: 'Refused.' }], null)).map(({ value }) => value)).toEqual(['Our Claude'])
})

it('finds a model by any of its words, and by its provider', () => {
  const [, { items }] = groupsOf(ai([opus], opus.id)) as [unknown, { items: Parameters<typeof isMatch>[0][] }]
  const found = (query: string) => isMatch(items[0]!, 'Our Claude', query)
  expect(['', 'opus', 'OPUS 5.6', 'our strong', 'claude-opus'].map(found)).toEqual([true, true, true, true, true])
  expect(['sonnet', 'opus sonnet', ID].map(found)).toEqual([false, false, false])
})

it('says when the prices were checked', () => {
  expect([pricesFrom(ai([{ id: 'plain' }, opus])), pricesFrom(ai([{ id: 'plain' }]))]).toEqual(['2026-12-31', null])
})

it('says when the model of a chat is gone or does not work', () => {
  const both = ai([{ id: 'plain' }, { id: 'other' }, opus])
  expect([null, 'plain', opus.id].map((id) => problemWith(both, id))).toEqual([null, null, null])
  expect(problemWith(both, 'old')).toBe('The model of this chat, old, is no longer available.')
  expect(problemWith(both, `${ID}/claude-1`)).toBe('The model of this chat, claude-1, is no longer available.')
  expect(problemWith(ai([{ ...opus, problem: 'Our Claude refused the key.' }]), opus.id)).toBe(
    'Our Claude refused the key.',
  )
  // The provider gave no list, so nobody can tell.
  expect(problemWith(ai([{ id: 'plain' }, opus]), 'old')).toBeNull()
})

it('shows the name of a model without the id of its provider', () => {
  expect([nameOf(opus.id), nameOf('openai/gpt-oss-20b')]).toEqual(['claude-opus-5-6', 'openai/gpt-oss-20b'])
})
