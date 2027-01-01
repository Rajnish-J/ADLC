import type { AiProvider } from '@adlc/contracts'
import { expect, it } from 'vitest'
import { stateOf, testText, toNewProvider, toProviderChange, valuesOf } from './providers.ts'

const provider: AiProvider = {
  id: '3f0e8a52-5b7a-4c0e-9d0f-0a1b2c3d4e5f',
  name: 'Local',
  kind: 'compatible',
  baseUrl: 'https://models.example.com/v1',
  enabled: true,
  extraModels: ['a', 'b'],
  lastTest: null,
  createdAt: '2026-12-31T00:00:00.000Z',
  updatedAt: '2026-12-31T00:00:00.000Z',
}

it('makes a new provider, named after its kind when nobody named it', () => {
  const values = { ...valuesOf(), baseUrl: 'https://left.over', apiKey: ' key ', extraModels: 'a, b,' }
  expect(toNewProvider(values).input).toEqual({
    name: 'Anthropic',
    kind: 'anthropic',
    apiKey: 'key',
    enabled: true,
    extraModels: ['a', 'b'],
  })
  const { errors } = toNewProvider({ ...valuesOf(), kind: 'compatible', extraModels: 'a, a' })
  expect(Object.keys(errors!).sort()).toEqual(['apiKey', 'baseUrl', 'extraModels', 'name'])
})

it('sends only what was changed, and never an empty key', () => {
  const change = (values: object) => toProviderChange({ ...valuesOf(provider), ...values }, provider)
  expect(valuesOf(provider).apiKey).toBe('')
  expect(change({}).input).toEqual({})
  expect(change({ name: 'Other', extraModels: 'a' }).input).toEqual({ name: 'Other', extraModels: ['a'] })
  expect(change({ apiKey: 'new' }).input).toEqual({ apiKey: 'new' })
  expect(change({ baseUrl: 'https://models.example.com/v1/' }).input).toEqual({})
  expect(change({ baseUrl: 'https://other.example.com' }).errors).toEqual({
    apiKey: 'Give the key again when you change the address.',
  })
  expect(change({ baseUrl: 'https://other.example.com', apiKey: 'new' }).input).toEqual({
    baseUrl: 'https://other.example.com',
    apiKey: 'new',
  })
})

it('says how the last test went', () => {
  const at = '2026-12-31T10:20:30.000Z'
  const good = { at, ok: true, problem: null, models: 12 }
  const bad = { at, ok: false, problem: 'Local refused the key.', models: 0 }
  expect([null, good, bad].map((lastTest) => stateOf({ enabled: true, lastTest }))).toEqual([
    'not tested',
    'works',
    'problem',
  ])
  expect(stateOf({ enabled: false, lastTest: good })).toBe('off')
  expect(testText({ lastTest: good })).toBe('Tested 2026-12-31 10:20 UTC: it works and lists 12 models.')
  expect(testText({ lastTest: bad })).toBe('Tested 2026-12-31 10:20 UTC: Local refused the key.')
})
