import type { RepositoryChoice, RepositoryChoices, RepositorySource } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { addressOf, choicesPath, noteOf, withPage } from './repositoryChoices.ts'
import { Choices } from './RepositoryPicker.tsx'

const one = (name: string, more: Partial<RepositoryChoice> = {}): RepositoryChoice => ({
  owner: 'acme',
  name,
  private: false,
  defaultBranch: 'main',
  changedAt: '2027-01-01T09:00:00.000Z',
  connectionId: '3f0f3c58-6a3c-4e0b-9d5c-000000000001',
  ...more,
})
const source = (more: Partial<RepositorySource> = {}): RepositorySource => ({
  owner: 'acme',
  kind: 'app_installation',
  problem: null,
  partial: false,
  manageUrl: 'https://github.com/organizations/acme/settings/installations/7',
  ...more,
})
const list = (names: string[], more: Partial<RepositoryChoices> = {}): RepositoryChoices => ({
  repositories: names.map((name) => one(name)),
  total: names.length,
  cut: false,
  sources: [source()],
  ...more,
})
const show = (shown: RepositoryChoices | null, chosen: RepositoryChoice | null = null) =>
  renderToStaticMarkup(
    createElement(Choices, {
      id: 'x',
      search: '',
      list: shown,
      busy: false,
      chosen,
      onChoose: () => {},
      onSearch: () => {},
      onMore: () => {},
    }),
  )

it('asks for a page of what somebody searches', () => {
  expect(choicesPath('DEMO', '', 1)).toBe('/projects/DEMO/repository/choices')
  expect(choicesPath('DEMO', ' a&b ', 2)).toBe('/projects/DEMO/repository/choices?search=a%26b&page=2')
})

it('adds a page to those that are shown, and none twice', () => {
  expect(withPage(null, list(['a'])).repositories.map(({ name }) => name)).toEqual(['a'])
  const both = withPage(list(['a', 'b']), list(['b', 'c'], { total: 3 }))
  expect(both.repositories.map(({ name }) => name)).toEqual(['a', 'b', 'c'])
  expect(both.total).toBe(3)
})

it('says how to give access when something is missing', () => {
  expect(noteOf(source())).toBeNull()
  expect(noteOf(source({ partial: true }))).toMatchObject({ link: { href: source().manageUrl } })
  expect(noteOf(source({ problem: 'person' }))?.text).toContain('give you access')
  expect(noteOf(source({ kind: 'pat', manageUrl: null, problem: 'person' }))).toMatchObject({ link: null })
  for (const problem of ['token_rejected', 'not_found', 'not_configured', 'rate_limited', 'unreachable'] as const) {
    expect(noteOf(source({ problem }))?.text).toContain('acme')
  }
})

it('shows each repository with who can see it and when it changed', () => {
  const html = show(list(['shop'], { repositories: [one('shop', { private: true })], total: 31 }), one('shop'))
  expect(html).toContain('acme/shop')
  expect(html).toContain('Private')
  expect(html).toContain('aria-pressed="true"')
  expect(html).toContain('Show more (30 left)')
  expect(show(list([], { total: 0 }))).toContain('Nothing found.')
  expect(show(list(['empty'], { repositories: [one('empty', { changedAt: null })] }))).toContain('no commits yet')
})

it('points to the address when there is no connection', () => {
  expect(show(list([], { sources: [] }))).toContain('no Git connection')
  expect(addressOf(one('shop'))).toBe('https://github.com/acme/shop')
})
