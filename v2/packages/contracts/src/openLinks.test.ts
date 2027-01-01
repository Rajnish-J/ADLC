import { expect, it } from 'vitest'
import { openLinkFor, openPageFor, OpenTargetSchema } from './openLinks.js'

const RUN = '0b6d1c0e-7c1f-4f7e-9a51-6f0d9e0b1a01'
const read = (link: string) => Object.fromEntries(new URL(link).searchParams)

it('leads to a project, a story or a run, and says for which platform', () => {
  for (const target of [{ project: 'DEMO' }, { project: 'DEMO', story: 42 }, { project: 'DEMO', run: RUN }]) {
    const link = read(openLinkFor('https://adlc.example.com', target))
    expect(link.platform).toBe('https://adlc.example.com')
    expect(OpenTargetSchema.parse(link)).toEqual(target)
  }
  expect(openPageFor({ project: 'DEMO' })).toBe('/projects/DEMO/open')
  expect(openPageFor({ project: 'DEMO', story: 42 })).toBe('/projects/DEMO/open?story=42')
  expect(openPageFor({ project: 'DEMO', run: RUN })).toBe(`/projects/DEMO/open?run=${RUN}`)
})

it.each([
  ['no project', {}],
  ['a path as the project', { project: '../me' }],
  ['a story that is no number', { project: 'DEMO', story: '1/../2' }],
  ['story 0', { project: 'DEMO', story: '0' }],
  ['a run that is no id', { project: 'DEMO', run: 'x' }],
  ['two things at once', { project: 'DEMO', story: '1', run: RUN }],
])('is nothing with %s', (_name, query) => {
  expect(OpenTargetSchema.safeParse(query).success).toBe(false)
})
