import type { ProjectDetails } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProjectSearch } from './ProjectSearch.tsx'
import { parseView, sortedBy, sortProjects, VIEW_COOKIE, viewCookie, type ProjectsView } from './projectsView.ts'

const details = (key: string, name: string, role: ProjectDetails['role'], createdAt: string) =>
  ({ project: { id: key, key, name, description: `About ${name}`, createdAt }, role }) as ProjectDetails
const projects = [
  details('PAY', 'shop 10', 'viewer', '2026-01-02T00:00:00.000Z'),
  details('OPS', 'Shop 9', 'owner', '2026-01-03T00:00:00.000Z'),
  details('ADM', 'Admin', null, '2026-01-01T00:00:00.000Z'),
]
const USUAL = parseView(undefined)
const table: ProjectsView = { ...USUAL, layout: 'table' }

describe('the kept view', () => {
  it('comes back as it was', () => {
    const view: ProjectsView = { layout: 'table', columns: ['key', 'created'], sortBy: 'created', descending: true }
    const cookie = viewCookie(view)
    expect(cookie).toContain('samesite=lax')
    expect(parseView(new RegExp(`^${VIEW_COOKIE}=([^;]+)`).exec(cookie)![1])).toEqual(view)
  })

  it('is the usual one for what it does not know', () => {
    for (const saved of [
      undefined,
      '',
      'nonsense',
      '%',
      '[]',
      'null',
      '{"layout":"list","sortBy":1,"columns":"key"}',
    ]) {
      expect(parseView(saved)).toEqual(USUAL)
    }
    expect(parseView('{"layout":"table","columns":["gone","role"]}')).toMatchObject({
      ...{ layout: 'table', columns: ['role'], sortBy: 'name' },
    })
  })
})

it.each([
  ['name', false, ['ADM', 'OPS', 'PAY']],
  ['name', true, ['PAY', 'OPS', 'ADM']],
  ['key', false, ['ADM', 'OPS', 'PAY']],
  ['role', false, ['ADM', 'OPS', 'PAY']],
  ['created', true, ['OPS', 'PAY', 'ADM']],
] as const)('sorts by %s, descending: %s', (sortBy, descending, keys) => {
  expect(sortProjects(projects, { sortBy, descending }).map(({ project }) => project.key)).toEqual(keys)
})

it('turns the order around at the second click', () => {
  const first = sortedBy(USUAL, 'created')
  expect(first).toMatchObject({ sortBy: 'created', descending: false })
  expect(sortedBy(first, 'created').descending).toBe(true)
  expect(sortedBy(sortedBy(first, 'created'), 'name')).toMatchObject({ sortBy: 'name', descending: false })
})

it('shows the chosen columns, and says how the table is sorted', () => {
  const html = (savedView: ProjectsView, initial?: string) =>
    renderToStaticMarkup(createElement(ProjectSearch, { projects, savedView, ...(initial && { initial }) }))
  const all = html(table)
  expect(all).toContain('aria-sort="ascending"')
  expect(all).toContain('About Admin')
  expect(all).toContain('href="/projects/OPS"')
  expect(html({ ...table, columns: [] })).not.toContain('About Admin')
  expect(html(table, 'admin')).not.toContain('href="/projects/OPS"')
  expect(html(USUAL)).not.toContain('<table')
})
