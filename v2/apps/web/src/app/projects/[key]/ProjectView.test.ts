import type { Actor, Project } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ProjectView } from './ProjectView.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {} }) }))

const project: Project = {
  id: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33',
  key: 'DEMO',
  name: 'Demo',
  description: 'A sample',
  settings: {},
  archivedAt: null,
  createdAt: '2026-12-22T09:00:00.000Z',
}

it.each<[Actor['orgRole'], Actor['projectRole'], boolean]>([
  ['org_admin', null, true],
  ['member', 'owner', true],
  ['member', 'lead', false],
  ['member', 'developer', false],
  ['member', 'viewer', false],
])('org role %s, project role %s: form is %s', (orgRole, projectRole, form) => {
  const html = renderToStaticMarkup(
    createElement(ProjectView, { project, actor: { userId: 'me', orgRole, projectRole } }),
  )
  expect(html.includes('<form>') && html.includes('Save</button>')).toBe(form)
  expect(/<form|<input|<button/.test(html)).toBe(form)
  expect(html).toContain('A sample')
})
