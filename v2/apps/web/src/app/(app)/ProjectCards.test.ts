import type { ProjectDetails } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { ProjectCards } from './ProjectCards.tsx'

const details = (key: string, role: ProjectDetails['role'], description: string) =>
  ({ project: { id: key, key, name: `${key} name`, description }, role }) as ProjectDetails

const render = (projects: ProjectDetails[]) => renderToStaticMarkup(createElement(ProjectCards, { projects }))

it('links one card to each project, with its role', () => {
  const html = render([details('DEMO', 'lead', 'A sample'), details('OPS', null, '')])
  expect(html).toContain('href="/projects/DEMO"')
  expect(html).toContain('href="/projects/OPS"')
  for (const text of ['DEMO name', 'A sample', '>lead<', '>org admin<', 'No description.']) expect(html).toContain(text)
})

it('says so when there are none', () => {
  expect(render([])).toContain('No projects yet')
})
