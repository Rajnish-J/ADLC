import { PLATFORM_PARTS, type PlatformStatus } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { limitName, limitText, PARTS, summaryOf } from './status.ts'
import { StatusView } from './StatusView.tsx'

const status = (states: Partial<Record<string, PlatformStatus['parts'][number]['state']>> = {}): PlatformStatus => ({
  parts: PLATFORM_PARTS.map((id) => ({ id, state: states[id] ?? 'works' })),
  signIn: ['google', 'github'],
  aiProviders: { added: 2, failed: 1 },
  limits: [
    { id: 'all', max: 600, seconds: 60 },
    { id: 'somethingNew', max: 3, seconds: 90 },
  ],
  checkedAt: '2027-01-01T09:05:00.000Z',
})
const html = (given: PlatformStatus) => renderToStaticMarkup(createElement(StatusView, { status: given }))

it('says what is missing, and what does not work without it', () => {
  const shown = html(status({ embeddings: 'missing', orchestrator: 'down' }))
  expect(shown).toContain('1 part does not answer, 1 is not set up.')
  expect(shown).toContain('Without it, searches in memory and code find only the same words.')
  expect(shown).toContain('AI_EMBEDDING_MODEL')
  expect(shown).toContain('With Google and GitHub.')
  expect(shown).toContain('Beside the one of the server, admins added 2. The last test of 1 of them failed.')
  // What works needs no explanation.
  expect(shown).not.toContain(PARTS.database.without)
  expect(summaryOf(status())).toBe('Every part is set up.')
})

it('shows every limit, also one that it has no words for', () => {
  expect(html(status())).toContain('600 a minute')
  expect(limitName('somethingNew')).toBe('somethingNew')
  expect(limitText({ max: 3, seconds: 90 })).toBe('3 in 90 seconds')
  expect(limitText({ max: 30, seconds: 600 })).toBe('30 in 10 minutes')
})
