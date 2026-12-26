import type { Actor, Project, WorkflowList } from '@adlc/contracts'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { WorkflowRows } from './lists.tsx'
import { ProjectFrame } from './ProjectFrame.tsx'
import { ProjectTabs } from './ProjectTabs.tsx'

const html = (element: ReactElement) => renderToStaticMarkup(element)
const actor = (projectRole: Actor['projectRole'], orgRole: Actor['orgRole'] = 'member'): Actor => ({
  userId: 'me',
  orgRole,
  projectRole,
})
const tabs = (who: Actor) => html(createElement(ProjectTabs, { projectKey: 'DEMO', current: 'Members', actor: who }))

it('links every tab, and marks the current one', () => {
  const shown = tabs(actor('lead'))
  for (const path of ['', '/workflow', '/agents', '/code', '/members', '/memory', '/activity', '/settings']) {
    expect(shown).toContain(`href="/projects/DEMO${path}"`)
  }
  expect(shown.match(/aria-current="page"/g)).toHaveLength(1)
  expect(shown).toMatch(/<a[^>]*aria-current="page"[^>]*>Members<\/a>/)
})

it.each<[Actor, boolean]>([
  [actor(null, 'org_admin'), true],
  [actor('owner'), true],
  [actor('lead'), true],
  [actor('developer'), false],
  [actor('viewer'), false],
])('shows Activity to %o: %s', (who, shown) => {
  expect(tabs(who).includes('>Activity<')).toBe(shown)
})

it('says so when a list is empty', () => {
  expect(html(createElement(WorkflowRows, { projectKey: 'DEMO', workflows: [] }))).toContain('No workflows yet')
})

it('lists what the project has', () => {
  const workflow = { id: 'w', name: 'Delivery', description: '', version: 3, source: 'builtin', isDefault: true }
  for (const [element, texts] of [
    [
      createElement(WorkflowRows, { projectKey: 'DEMO', workflows: [workflow] as WorkflowList['workflows'] }),
      ['Delivery', 'href="/projects/DEMO/workflow/w"', 'Version 3', '>default<', '>builtin<'],
    ],
  ] as const) {
    for (const text of texts) expect(html(element)).toContain(text)
  }
})

it('shows the header and tabs while the content of a tab loads', () => {
  const Pending = (() => new Promise(() => {})) as unknown as () => null
  const project = { key: 'DEMO', name: 'Demo' } as Project
  const frame = { project, actor: actor('lead'), tab: 'Members' as const, children: createElement(Pending) }
  const shown = html(createElement(ProjectFrame, frame))
  for (const text of ['Demo (DEMO)</h1>', '>Settings</a>', 'aria-busy="true"', 'Loading members']) {
    expect(shown).toContain(text)
  }
})
