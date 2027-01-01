import type { Actor, AgentDetail, Skill } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  filterEntries,
  filterOf,
  readOnlyReason,
  slugOf,
  stagesOf,
  toCreateInput,
  toUpdateInput,
  valuesOf,
} from './catalog.ts'
import { CatalogBar, AgentRows, SkillRows } from './CatalogRows.tsx'
import { EntryView } from './EntryView.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }))

const actor = (projectRole: Actor['projectRole'], orgRole: Actor['orgRole'] = 'member'): Actor => ({
  userId: 'me',
  orgRole,
  projectRole,
})
const CONFIGURERS = [actor(null, 'org_admin'), actor('owner'), actor('lead')]
const READERS = [actor('developer'), actor('viewer')]

const skill: Skill = {
  id: 's',
  slug: 'use-zod',
  source: 'platform',
  projectId: 'p',
  branch: null,
  sourcePath: null,
  name: 'Use Zod',
  description: 'Validates',
  instructions: 'Parse <b>everything</b>.',
  minProjectRole: null,
  issues: [],
  createdAt: '2026-12-22T09:05:30.000Z',
}
const agent: AgentDetail = {
  ...skill,
  id: 'a',
  slug: 'planner',
  name: 'Planner',
  description: 'Plans',
  stage: 'plan',
  executionTarget: 'local',
  tools: ['read_files', 'search_code'],
  model: null,
  enabled: false,
}
const found: AgentDetail = {
  ...agent,
  id: 'r',
  name: 'Linter',
  stage: 'review',
  source: 'repository',
  branch: 'main',
  sourcePath: '.claude/agents/linter.md',
  issues: ['No description.'],
  enabled: true,
}

const agentRows = (who: Actor, agents = [agent, found], filtered = false) =>
  renderToStaticMarkup(createElement(AgentRows, { projectKey: 'DEMO', actor: who, agents, filtered }))
const view = (who: Actor, entry: Skill | AgentDetail) =>
  renderToStaticMarkup(createElement(EntryView, { project: { id: 'p', key: 'DEMO' }, actor: who, entry }))

describe('lists', () => {
  it('shows agents with their stage, state, source and issues', () => {
    const html = agentRows(actor('viewer'))
    for (const text of ['Planner', 'plan, Plans', '>disabled<', '>platform<', '>repository<', '>1 issue<']) {
      expect(html).toContain(text)
    }
    expect(html).toContain('href="/projects/DEMO/agents/a"')
    expect(html.match(/>disabled</g)).toHaveLength(1)
  })

  it('shows skills with their source', () => {
    const html = renderToStaticMarkup(createElement(SkillRows, { projectKey: 'DEMO', skills: [skill] }))
    for (const text of ['Use Zod', 'use-zod, Validates', '>platform<', 'href="/projects/DEMO/skills/s"']) {
      expect(html).toContain(text)
    }
  })

  it('says so when a list is empty, or nothing matches', () => {
    expect(agentRows(actor('lead'), [])).toContain('No agents yet')
    expect(agentRows(actor('lead'), [], true)).toContain('No agent matches')
    const skills = (filtered: boolean) =>
      renderToStaticMarkup(createElement(SkillRows, { projectKey: 'DEMO', skills: [], filtered }))
    expect(skills(false)).toContain('No skills yet')
    expect(skills(true)).toContain('No skill matches')
  })

  it('links agents and skills, and marks the current one', () => {
    const html = renderToStaticMarkup(createElement(CatalogBar, { projectKey: 'DEMO', kind: 'skill', children: null }))
    expect(html).toContain('href="/projects/DEMO/agents"')
    expect(html).toMatch(/aria-current="true"[^>]*>Skills</)
  })
})

describe('permissions', () => {
  it('gives the switches only to those who may configure', () => {
    for (const who of CONFIGURERS) {
      expect(agentRows(who)).toContain('aria-label="Use Planner"')
      expect(agentRows(who).match(/role="switch"/g)).toHaveLength(2)
    }
    for (const who of READERS) expect(agentRows(who)).not.toContain('role="switch"')
  })

  it('offers Edit only for platform entries, to those who may configure', () => {
    for (const who of CONFIGURERS) {
      for (const entry of [agent, skill]) expect(view(who, entry)).toContain('>Edit</button>')
      expect(view(who, found)).not.toContain('>Edit</button>')
      expect(view(who, found)).toContain('role="switch"')
    }
    for (const who of READERS) expect(view(who, agent)).not.toContain('<button')
    expect(view(actor('lead'), skill)).not.toContain('role="switch"')
  })

  it('says why an entry is read-only', () => {
    expect(readOnlyReason({ source: 'platform', sourcePath: null })).toBeNull()
    expect(readOnlyReason({ source: 'builtin', sourcePath: null })).toContain('ships with the platform')
    expect(view(actor('lead'), found)).toContain('Edit it in the repository, in .claude/agents/linter.md.')
  })
})

it('shows everything about an entry, with the instructions as plain text', () => {
  const html = view(actor('viewer'), found)
  for (const text of ['in VS Code', 'default of the harness', 'read_files, search_code', 'every member', 'main']) {
    expect(html).toContain(text)
  }
  expect(html).toContain('No description.')
  expect(html).toContain('Parse &lt;b&gt;everything&lt;/b&gt;.')
  expect(view(actor('viewer'), skill)).not.toContain('>Stage<')
})

describe('filters', () => {
  const NONE = { source: null, stage: null, state: null }

  it('reads the address, and ignores what nothing can have', () => {
    expect(stagesOf([found, agent, agent])).toEqual(['plan', 'review'])
    expect(filterOf({ source: 'builtin', stage: 'plan', state: 'off' }, ['plan'])).toEqual({
      source: 'builtin',
      stage: 'plan',
      state: 'off',
    })
    expect(filterOf({ source: 'nowhere', stage: 'x', state: ['on', 'off'] }, ['plan'])).toEqual(NONE)
  })

  it('keeps what matches all of them', () => {
    const names = (filter: object) => filterEntries([agent, found], { ...NONE, ...filter }).map(({ name }) => name)
    expect(names({})).toEqual(['Planner', 'Linter'])
    expect(names({ source: 'repository' })).toEqual(['Linter'])
    expect(names({ stage: 'plan' })).toEqual(['Planner'])
    expect(names({ state: 'on' })).toEqual(['Linter'])
    expect(names({ state: 'on', stage: 'plan' })).toEqual([])
  })
})

describe('form', () => {
  it('makes a slug from the name', () => {
    expect(slugOf(' API  Reviewer! ')).toBe('api-reviewer')
    expect(slugOf('***')).toBe('')
  })

  it('turns the values into a new agent or skill', () => {
    const values = { ...valuesOf(null), name: ' Checker ', slug: 'checker', stage: 'review', instructions: 'Check.' }
    const common = { name: 'Checker', slug: 'checker', description: '', instructions: 'Check.', minProjectRole: null }
    expect(toCreateInput('agent', { ...values, tools: 'a, b,', model: ' ' }).input).toEqual({
      ...common,
      stage: 'review',
      executionTarget: 'local',
      tools: ['a', 'b'],
      model: null,
    })
    expect(toCreateInput('skill', values).input).toEqual(common)
  })

  it('says what is missing', () => {
    expect(Object.keys(toCreateInput('agent', valuesOf(null)).errors!).sort()).toEqual([
      'instructions',
      'name',
      'slug',
      'stage',
    ])
    expect(toCreateInput('skill', valuesOf(null)).errors).not.toHaveProperty('stage')
  })

  it('sends only what an edit changed, and never the slug', () => {
    const values = valuesOf(agent)
    expect(toUpdateInput('agent', values, agent).input).toEqual({})
    expect(toUpdateInput('agent', { ...values, slug: 'other', tools: 'read_files', model: 'm' }, agent).input).toEqual({
      tools: ['read_files'],
      model: 'm',
    })
    expect(toUpdateInput('skill', { ...valuesOf(skill), name: '' }, skill).errors).toHaveProperty('name')
  })
})
