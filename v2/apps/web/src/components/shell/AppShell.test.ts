import type { Me } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { SessionProvider } from '../SessionProvider.tsx'
import { AppShell } from './AppShell.tsx'
import { isCurrent } from './nav.ts'

vi.mock('next/navigation.js', () => ({ usePathname: () => '/projects/demo', useRouter: () => ({}) }))

const me = { user: { displayName: 'Ada Lovelace' }, organization: { name: 'Analytical Engines' } } as Me

const html = renderToStaticMarkup(
  createElement(SessionProvider, {
    me,
    children: createElement(AppShell, { sidebarOpen: true, dataSource: 'mock', children: 'the page' }),
  }),
)

it('has a skip link to the main content, and landmarks', () => {
  expect(html).toContain('href="#main"')
  expect(html).toMatch(/<main id="main"[^>]*>the page<\/main>/)
  for (const tag of ['<header', '<nav aria-label="Main"', '<nav aria-label="Quick"']) expect(html).toContain(tag)
})

it('marks Projects as current on a project page', () => {
  // Once in the sidebar, once in the phone dock.
  expect(html.match(/aria-current="page"/g)).toHaveLength(2)
})

it('says which data is shown', () => {
  expect(html).toContain('Mock<')
  expect(html).toMatch(/role="switch"[^>]*aria-checked="false"|aria-checked="false"[^>]*role="switch"/)
})

it('names who is signed in', () => {
  expect(html).toContain('aria-label="Account menu for Ada Lovelace"')
})

it.each([
  ['/', '/', true],
  ['/', '/projects/DEMO', false],
  ['/projects', '/projects', true],
  ['/projects', '/projects/DEMO', true],
  ['/projects', '/projects/DEMO/members', true],
  ['/projects', '/', false],
  ['/', '/account', false],
  ['/account', '/account', true],
  ['/chat', '/chat/1', true],
  ['/code', '/chat', false],
])('is %s current on %s: %s', (href, pathname, current) => {
  expect(isCurrent(href, pathname)).toBe(current)
})
