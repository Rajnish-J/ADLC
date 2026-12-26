import type { Actor, Project } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ArchiveProject } from './ArchiveProject.tsx'
import { HarnessSettings } from './HarnessSettings.tsx'
import { ProjectView } from './ProjectView.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }))

const project = (settings: Project['settings'] = {}): Project => ({
  id: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33',
  key: 'DEMO',
  name: 'Demo',
  description: 'A sample',
  settings,
  archivedAt: null,
  createdAt: '2026-12-22T09:00:00.000Z',
})
const actor = (projectRole: Actor['projectRole'], orgRole: Actor['orgRole'] = 'member'): Actor => ({
  userId: 'me',
  orgRole,
  projectRole,
})
type Part = typeof ProjectView | typeof HarnessSettings | typeof ArchiveProject
const show = (part: Part, who: Actor, settings?: Project['settings']) =>
  renderToStaticMarkup(createElement(part, { project: project(settings), actor: who }))
const checked = (html: string) => html.match(/aria-checked="true"/g)?.length ?? 0

it.each<[Actor, boolean]>([
  [actor(null, 'org_admin'), true],
  [actor('owner'), true],
  [actor('lead'), false],
  [actor('developer'), false],
  [actor('viewer'), false],
])('%o may change harnesses and archive: %s', (who, may) => {
  const harnesses = show(HarnessSettings, who)
  expect(harnesses.includes('Save harnesses')).toBe(may)
  expect(/<form|<input|<button|role="checkbox"/.test(harnesses)).toBe(may)
  expect(show(ArchiveProject, who).includes('Archive project')).toBe(may)
})

it('shows the key to everyone, and lets nobody change it', () => {
  for (const who of [actor('owner'), actor('viewer')]) {
    const html = show(ProjectView, who)
    expect(html).toContain('>DEMO</dd>')
    expect(html).toContain('cannot be changed')
    expect(html).not.toMatch(/<input[^>]*value="DEMO"/)
  }
})

it('checks the allowed harnesses, also those it does not know', () => {
  const some = show(HarnessSettings, actor('owner'), { allowedHarnesses: ['copilot', 'roo-code'] })
  expect(checked(some)).toBe(2)
  for (const text of ['Claude Code', 'GitHub Copilot', 'Codex', 'roo-code', 'Only the checked ones']) {
    expect(some).toContain(text)
  }
  const all = show(HarnessSettings, actor('owner'))
  expect(checked(all)).toBe(0)
  expect(all).toContain('every harness is allowed')
})

it('names the allowed harnesses for those who cannot change them', () => {
  const viewer = actor('viewer')
  expect(show(HarnessSettings, viewer, { allowedHarnesses: ['copilot', 'x'] })).toContain('GitHub Copilot, x')
  expect(show(HarnessSettings, viewer)).toContain('Every harness is allowed.')
})
