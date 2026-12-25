import type {
  Actor,
  AgentList,
  AuditPage,
  Member,
  MemoryItem,
  Project,
  ProjectRepository,
  Story,
  WorkflowList,
} from '@adlc/contracts'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { ActivityRows, AgentRows, MemberRows, MemoryRows, RepositoryRow, StoryRows, WorkflowRows } from './lists.tsx'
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
  const page = { entries: [], actors: [], nextCursor: null }
  for (const [element, text] of [
    [createElement(StoryRows, { stories: [] }), 'No stories yet'],
    [createElement(WorkflowRows, { workflows: [] }), 'No workflows yet'],
    [createElement(AgentRows, { agents: [] }), 'No agents yet'],
    [createElement(RepositoryRow, { repository: null }), 'No repository linked'],
    [createElement(MemberRows, { members: [] }), 'No members yet'],
    [createElement(MemoryRows, { items: [] }), 'No memories yet'],
    [createElement(ActivityRows, { page }), 'No activity yet'],
    [createElement(ActivityRows, { page: null }), 'Only leads, owners and org admins'],
  ] as const) {
    expect(html(element)).toContain(text)
  }
})

const at = '2026-12-22T09:05:30.000Z'

it('lists what the project has', () => {
  const story = {
    id: 's',
    key: 'DEMO-1',
    title: 'Login',
    status: 'in_review',
    priority: 'low',
    assignee: null,
  } as Story
  const workflow = { id: 'w', name: 'Delivery', description: '', version: 3, source: 'builtin', isDefault: true }
  const agent = { id: 'a', name: 'Planner', description: 'Plans', stage: 'plan', source: 'builtin', enabled: false }
  const member = { user: { id: 'u', displayName: 'Ada', email: 'ada@example.com' }, role: 'owner', createdAt: at }
  const memory = { id: 'm', title: 'Use UTC', kind: 'decision', scope: 'project', status: 'accepted', updatedAt: at }
  for (const [element, texts] of [
    [createElement(StoryRows, { stories: [story] }), ['Login', 'DEMO-1, low priority, unassigned', '>in review<']],
    [
      createElement(WorkflowRows, { workflows: [workflow] as WorkflowList['workflows'] }),
      ['Delivery', 'Version 3', '>default<', '>builtin<'],
    ],
    [createElement(AgentRows, { agents: [agent] as AgentList['agents'] }), ['Planner', 'plan, Plans', '>disabled<']],
    [
      createElement(MemberRows, { members: [member] as Member[] }),
      ['Ada', 'ada@example.com, joined 2026-12-22', '>owner<'],
    ],
    [createElement(MemoryRows, { items: [memory] as MemoryItem[] }), ['Use UTC', 'decision, project', '>accepted<']],
  ] as const) {
    for (const text of texts) expect(html(element)).toContain(text)
  }
})

it('shows the linked repository, and why its sync failed', () => {
  const repository = {
    owner: 'octo',
    name: 'hello',
    defaultBranch: null,
    lastSyncedAt: null,
    status: 'failed',
    lastError: 'No access.',
  } as ProjectRepository
  const shown = html(createElement(RepositoryRow, { repository }))
  for (const text of ['octo/hello', 'not synced yet', '>failed<', 'No access.']) expect(shown).toContain(text)
})

it('names who made each change', () => {
  const entry = (id: number, actorId: string | null) => ({
    id,
    action: 'story.status_changed',
    actorId,
    client: 'web',
    createdAt: at,
  })
  const page = {
    entries: [entry(3, 'u'), entry(2, 'gone'), entry(1, null)],
    actors: [{ id: 'u', displayName: 'Ada' }],
    nextCursor: 1,
  } as AuditPage
  const shown = html(createElement(ActivityRows, { page }))
  for (const text of ['story status changed', 'Ada, 2026', 'A removed user', 'The platform', 'latest 3 changes']) {
    expect(shown).toContain(text)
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
