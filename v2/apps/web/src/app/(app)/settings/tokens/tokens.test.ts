import type { AccessToken } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { TokenManager } from './TokenManager.tsx'
import { isForgotten, sorted, usedText } from './tokens.ts'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }))

const NOW = Date.parse('2027-06-30T12:00:00.000Z')
const token = (name: string, change: Partial<AccessToken> = {}): AccessToken => ({
  ...{ id: name, kind: 'computer', name, hint: 'sdlc_pat_ab12', createdAt: '2027-01-01T10:00:00.000Z' },
  ...{ lastUsedAt: '2027-06-29T10:00:00.000Z', expiresAt: null, ...change },
})
const copied = token('Script', { kind: 'token', lastUsedAt: null, expiresAt: '2028-01-01T10:00:00.000Z' })
const old = token('Old laptop', { lastUsedAt: '2027-03-31T10:00:00.000Z' })
const never = token('Never', { lastUsedAt: null })

it('points out a computer that was not used for 90 days, and never a token that was copied', () => {
  expect([old, never, token('PC'), copied].map((one) => isForgotten(one, NOW))).toEqual([true, true, false, false])
  expect(isForgotten(token('Edge', { lastUsedAt: '2027-04-02T10:00:00.000Z' }), NOW)).toBe(false)
})

it('has the computers apart, with the one that was not used for the longest time first', () => {
  const { computers, copied: tokens } = sorted([token('PC'), copied, old, never], NOW)
  expect(computers.map(({ name }) => name)).toEqual(['Never', 'Old laptop', 'PC'])
  expect(tokens).toEqual([copied])
})

it('says when something was made, used and ends', () => {
  expect(usedText(token('PC'))).toBe('Signed in 2027-01-01, last used 2027-06-29')
  expect(usedText(copied)).toBe('Created 2027-01-01, expires 2028-01-01, never used')
})

it('shows both lists', () => {
  const html = (tokens: AccessToken[]) => renderToStaticMarkup(createElement(TokenManager, { tokens, now: NOW }))
  const shown = html([token('PC'), old, copied])
  expect(shown.match(/Not used for 90 days/g)).toHaveLength(1)
  expect(shown.indexOf('Old laptop')).toBeLessThan(shown.indexOf('PC'))
  expect(shown).toContain('Script')
  expect(html([])).toContain('No computer is signed in')
  expect(html([])).toContain('No tokens yet')
})
