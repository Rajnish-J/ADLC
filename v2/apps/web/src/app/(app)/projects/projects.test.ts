import type { ProjectDetails } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { CreateProjectDialog } from './CreateProjectDialog.tsx'
import { filterProjects } from './filterProjects.ts'
import { ProjectSearch } from './ProjectSearch.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }))

const details = (key: string, name: string, description = '') =>
  ({ project: { id: key, key, name, description }, role: 'lead' }) as ProjectDetails
const projects = [details('PAY', 'Payment Service', 'Cards and invoices'), details('OPS', 'Operations')]

it.each([
  ['', ['PAY', 'OPS']],
  ['  ', ['PAY', 'OPS']],
  ['payment', ['PAY']],
  ['ops', ['OPS']],
  ['INVOICES pay', ['PAY']],
  ['payment operations', []],
])('finds by name, key or description: "%s"', (search, keys) => {
  expect(filterProjects(projects, search).map(({ project }) => project.key)).toEqual(keys)
})

const render = (list: ProjectDetails[], initial?: string) =>
  renderToStaticMarkup(createElement(ProjectSearch, { projects: list, initial }))

it('shows what matches, and offers to clear a search without a match', () => {
  expect(render(projects)).toContain('aria-label="Search projects"')
  expect(render(projects, 'ops')).not.toContain('href="/projects/PAY"')
  const none = render(projects, 'nope')
  for (const text of ['No project matches', 'Clear search', '0 of 2 projects match']) expect(none).toContain(text)
})

it('has no search when there are no projects', () => {
  expect(render([])).toContain('No projects yet')
  expect(render([])).not.toContain('type="search"')
})

it('starts closed, with a button to create a project', () => {
  const html = renderToStaticMarkup(createElement(CreateProjectDialog))
  expect(html).toContain('New project')
  expect(html).not.toContain('<form')
})
