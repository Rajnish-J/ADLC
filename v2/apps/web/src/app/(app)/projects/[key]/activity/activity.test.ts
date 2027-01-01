import type { AuditEntry, AuditPage } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  actionChoices,
  auditQuery,
  byDay,
  changesOf,
  describeEntry,
  filterOf,
  kindChoices,
  mergePages,
  pageQuery,
  viewOf,
  withKind,
  type ActivityFilter,
  type ActivityView,
} from './activity.ts'
import { ActivityFilters } from './ActivityFilters.tsx'
import { ActivityLog } from './ActivityLog.tsx'
import { Details } from './AuditTable.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ push: () => {} }) }))

const ADA = '5b0f6f0e-3c7a-4d0e-9f5e-0d6f3f1f7a11'
const STORY = '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33'
const NAMES = { people: { [ADA]: 'Ada' }, stories: { [STORY]: 'DEMO-4' } }
const NONE: ActivityFilter = { actorId: null, targetType: null, action: null }

const entry = (action: string, change: Partial<AuditEntry> = {}): AuditEntry => ({
  id: 1,
  orgId: STORY,
  projectId: STORY,
  actorId: ADA,
  action,
  targetType: action.split('.')[0]!,
  targetId: STORY,
  before: null,
  after: null,
  client: 'web',
  createdAt: '2026-12-22T09:05:30.000Z',
  ...change,
})
const page = (entries: AuditEntry[], nextCursor: number | null = null): AuditPage => ({
  entries,
  actors: [{ id: ADA, displayName: 'Ada' }],
  nextCursor,
})
const log = (view: ActivityView, shown: AuditPage, filter = NONE) =>
  renderToStaticMarkup(createElement(ActivityLog, { projectKey: 'DEMO', view, filter, page: shown, names: NAMES }))

describe('a sentence for an entry', () => {
  it.each<[string, Partial<AuditEntry>, string]>([
    ['project.created', { after: { key: 'DEMO' } }, 'created the project'],
    ['project.updated', { before: { name: 'A' }, after: { name: 'B' } }, 'changed the name of the project'],
    [
      'project.updated',
      { before: {}, after: { settingsKeys: ['allowedHarnesses', 'theme'], authMethod: 'session' } },
      'changed the allowed harnesses and setting theme of the project',
    ],
    ['member.added', { targetId: ADA, after: { role: 'lead' } }, 'added Ada as lead'],
    [
      'member.role_changed',
      { targetId: ADA, before: { role: 'lead' }, after: { role: 'owner' } },
      'changed the role of Ada from lead to owner',
    ],
    ['memory.accepted', { after: { title: 'Use UTC' } }, 'accepted the memory "Use UTC"'],
    ['memory.rejected', { after: { title: 'Use UTC' } }, 'rejected the memory "Use UTC"'],
    ['member.removed', { targetId: 'gone', before: { role: 'viewer' } }, 'removed a removed user, who was viewer'],
    [
      'story.status_changed',
      { before: { status: 'ready' }, after: { status: 'in_progress' } },
      'moved DEMO-4 from ready to in progress',
    ],
    ['story.updated', { after: { fields: ['title', 'dueDate'] } }, 'changed the title and due date of DEMO-4'],
    ['story.deleted', { targetId: 'gone', before: { title: 'Login' } }, 'deleted a story "Login"'],
    ['run.approved', { after: { stepId: 'plan' } }, 'approved step "plan" of a run'],
    ['agent.disabled', { after: { slug: 'planner', enabled: false } }, 'turned off the agent "planner"'],
    ['project.catalog_synced', { after: { branch: 'main' } }, 'synced agents and skills on main'],
    [
      'policy.updated',
      {
        before: { version: 1, rules: [{ id: STORY, kind: 'size', effect: 'note', maxFiles: 9 }] },
        after: { version: 2, rules: [{ id: ADA, kind: 'protected_paths', effect: 'block', paths: ['db/'] }] },
      },
      'changed the rules for agents: "Do not change db/. Otherwise the run stops.", not any more "Change at most 9 files."',
    ],
    ['policy.updated', { after: { version: 1, rules: 'odd' } }, 'changed the rules for agents'],
    ['guidelines.updated', { after: { version: 1, length: 9 } }, 'changed the guidelines for agents'],
    ['policy.exception.added', { after: { path: 'db/1.sql' } }, 'made an exception from a rule for db/1.sql'],
    ['benchmark.created', {}, 'made a benchmark'],
    ['environment.variable_added', { after: { name: 'SHOP_KEY', isSecret: true } }, 'stored a value for SHOP_KEY'],
    [
      'environment.variable_changed',
      { before: { name: 'A', isSecret: false }, after: { name: 'A', isSecret: true } },
      'made the stored value of A a secret',
    ],
    ['environment.variable_deleted', { before: { name: 'A' } }, 'deleted the stored value of A'],
    ['environment.variables_imported', { after: { added: ['A'], replaced: ['B'] } }, 'imported stored values: A, B'],
    ['environment.values_fetched', { after: { names: ['A', 'B'] } }, 'got stored values: A, B'],
    ['robot.self_repaired', {}, 'did this: robot self repaired'],
  ])('%s with %o', (action, change, sentence) => {
    expect(describeEntry(entry(action, change), NAMES)).toBe(sentence)
  })

  it('never breaks on values it does not expect', () => {
    for (const { value } of actionChoices(NONE)) {
      if (value === null) continue
      for (const values of [null, {}, { fields: 3, role: {}, title: null }]) {
        const sentence = describeEntry(entry(value, { before: values, after: values }), { people: {}, stories: {} })
        expect(sentence).not.toMatch(/undefined|null|\[object/)
      }
    }
  })
})

describe('filters', () => {
  it('reads the address, and ignores what the API would refuse', () => {
    expect(filterOf({ actorId: ADA, targetType: 'story', action: 'story.created', other: 'x' })).toEqual({
      actorId: ADA,
      targetType: 'story',
      action: 'story.created',
    })
    expect(filterOf({ actorId: 'nobody', targetType: ['a', 'b'], action: '' })).toEqual(NONE)
    expect([viewOf({}), viewOf({ view: 'x' }), viewOf({ view: 'audit' })]).toEqual(['feed', 'feed', 'audit'])
  })

  it('writes the address and the query of the API', () => {
    const filter = { ...NONE, targetType: 'story' }
    expect(auditQuery(NONE)).toBe('')
    expect(auditQuery(filter, 7)).toBe('?targetType=story&before=7')
    expect(pageQuery('feed', NONE)).toBe('')
    expect(pageQuery('audit', filter)).toBe('?view=audit&targetType=story')
  })

  it('offers the actions of the chosen kind, and whatever the address says', () => {
    const values = (filter: ActivityFilter) => actionChoices(filter).map(({ value }) => value)
    expect(values({ ...NONE, targetType: 'user' })).toEqual([
      null,
      'member.added',
      'member.role_changed',
      'member.removed',
    ])
    expect(values(NONE)).toContain('story.created')
    expect(actionChoices({ ...NONE, action: 'robot.woke_up' }).at(-1)?.label).toBe('robot woke up')
    expect(kindChoices({ ...NONE, targetType: 'odd_thing' }).at(-1)?.label).toBe('odd thing')
  })

  it('drops an action that cannot happen to the new kind', () => {
    const filter = { actorId: ADA, targetType: null, action: 'story.created' }
    expect(withKind(filter, 'story')).toEqual({ ...filter, targetType: 'story' })
    expect(withKind(filter, 'user')).toEqual({ ...filter, targetType: 'user', action: null })
    expect(withKind({ ...filter, targetType: 'story' }, null).action).toBe('story.created')
  })

  it('offers to clear them only when there are any', () => {
    const filters = (filter: ActivityFilter) =>
      renderToStaticMarkup(createElement(ActivityFilters, { projectKey: 'DEMO', view: 'feed', filter, people: [] }))
    expect(filters(NONE)).not.toContain('Clear filters')
    expect(filters({ ...NONE, action: 'story.created' })).toContain('Clear filters')
  })
})

describe('the list', () => {
  const entries = [
    entry('story.created', { id: 3, after: { title: 'Login' } }),
    entry('story.created', { id: 2, actorId: 'gone', createdAt: '2026-12-21T09:05:30.000Z' }),
    entry('repository.synced', { id: 1, actorId: null, client: 'api', createdAt: '2026-12-21T08:00:00.000Z' }),
  ]

  it('names who made each change, by day', () => {
    const html = log('feed', page(entries, 1))
    for (const text of ['Ada</span> created DEMO-4', 'A removed user', 'The platform', '09:05 UTC, web', 'Load more']) {
      expect(html).toContain(text)
    }
    expect(byDay(entries).map(({ day, entries }) => [day, entries.length])).toEqual([
      ['2026-12-22', 1],
      ['2026-12-21', 2],
    ])
  })

  it('shows the audit log as a table', () => {
    const html = log('audit', page(entries))
    for (const text of ['<table', 'story created', '2026-12-22 09:05 UTC', 'Repository', '>api<']) {
      expect(html).toContain(text)
    }
    expect(html).not.toContain('Load more')
  })

  it('shows the old and new values of an entry', () => {
    const changed = entry('story.updated', { before: { title: 'A', points: 1 }, after: { title: 'B', fields: ['x'] } })
    expect(changesOf(changed)).toEqual([
      { name: 'title', before: 'A', after: 'B' },
      { name: 'points', before: '1', after: undefined },
      { name: 'fields', before: undefined, after: '["x"]' },
    ])
    const html = renderToStaticMarkup(createElement(Details, { entry: changed }))
    for (const text of [STORY, 'changed to', 'none']) expect(html).toContain(text)
  })

  it('says why it is empty', () => {
    expect(log('feed', page([]))).toContain('No activity yet')
    const filtered = log('audit', page([]), { ...NONE, action: 'story.created' })
    expect(filtered).toContain('No such activity')
    expect(filtered).toContain('href="/projects/DEMO/activity?view=audit"')
  })

  it('keeps older entries when the newest page comes again', () => {
    const [newest, middle, oldest] = entries as [AuditEntry, AuditEntry, AuditEntry]
    const merged = mergePages(page([newest, middle], 2), page([middle, oldest], null))
    expect(merged.entries.map(({ id }) => id)).toEqual([3, 2, 1])
    expect(merged.nextCursor).toBeNull()
    expect(mergePages(page([newest], 3), null).nextCursor).toBe(3)
  })
})
