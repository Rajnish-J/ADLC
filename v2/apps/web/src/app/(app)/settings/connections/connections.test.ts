import { expect, it } from 'vitest'
import { stateOf, toConnectionInput } from './connections.ts'

const NOW = Date.parse('2026-01-01T00:00:00.000Z')

it.each([
  [null, null, 'active'],
  [null, '2026-01-02T00:00:00.000Z', 'active'],
  [null, '2026-01-01T00:00:00.000Z', 'expired'],
  ['2025-01-01T00:00:00.000Z', null, 'revoked'],
  ['2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z', 'revoked'],
])('revoked at %s, expires at %s: %s', (revokedAt, expiresAt, state) => {
  expect(stateOf({ revokedAt, expiresAt }, NOW)).toBe(state)
})

it('sends a token connection only', () => {
  const token = `github_pat_${'x'.repeat(60)}`
  expect(toConnectionInput({ name: 'Bot', owner: 'octocat', token }).input).toMatchObject({ kind: 'pat', token })
  const { errors } = toConnectionInput({ name: '', owner: 'not an owner', token: '' })
  expect(Object.keys(errors!).sort()).toEqual(['name', 'owner', 'token'])
})
