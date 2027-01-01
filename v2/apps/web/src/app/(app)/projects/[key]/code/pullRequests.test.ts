import { MERGE_STATES, type Actor, type PullRequestList, type RunDetail } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { controlsOf } from './code.ts'
import { PullRequests } from './PullRequests.tsx'
import { existingPull, mergeNote, pullOfRun, toPullInput } from './pullRequests.ts'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {} }) }))

const START = { title: '', body: '', head: 'fix/login', base: 'main', draft: false }
const SHA = 'a'.repeat(40)
const PULL: PullRequestList['pullRequests'][number] = {
  number: 7,
  title: 'Fix <the> login',
  url: 'https://github.com/acme/shop/pull/7',
  draft: false,
  head: 'fix/login',
  sha: SHA,
  base: 'main',
  isFork: false,
  by: 'ada',
  updatedAt: '2027-01-01T09:00:00.000Z',
  checks: 'passed',
}

const render = (projectRole: Actor['projectRole'], list: Partial<PullRequestList> = {}) =>
  renderToStaticMarkup(
    createElement(PullRequests, {
      projectKey: 'DEMO',
      controls: controlsOf({ userId: 'me', orgRole: 'member', projectRole }),
      start: START,
      branches: ['main'],
      returnTo: '/projects/DEMO/code',
      list: {
        problem: null,
        connection: null,
        pullRequests: [PULL],
        more: false,
        checksProblem: null,
        checkedAt: '2027-01-01T09:00:00.000Z',
        ...list,
      },
    }),
  )

describe('the list', () => {
  it('shows each with its checks, and buttons only to those who may use them', () => {
    const lead = render('lead')
    for (const text of [
      '#7 Fix &lt;the&gt; login',
      'checks passed',
      'fix/login into main',
      'Merge #7',
      'Open a pull request',
    ]) {
      expect(lead).toContain(text)
    }
    expect(render('developer')).toContain('Open a pull request')
    expect(render('developer')).not.toContain('Merge #7')
    expect(render('viewer')).not.toMatch(/Merge #7|Open a pull request/)
  })

  it('says what is missing, and who can give it', () => {
    const html = render('lead', { problem: 'missing_rights', connection: 'app_installation', pullRequests: [] })
    expect(html).toContain('The GitHub App may not read pull requests.')
    expect(html).not.toContain('No pull request is open.')
    const unknown = render('viewer', { pullRequests: [{ ...PULL, checks: null }], checksProblem: 'missing_rights' })
    expect(unknown).toContain('The checks are not known.')
    expect(unknown).not.toContain('no checks')
    expect(render('viewer', { pullRequests: [{ ...PULL, checks: null, isFork: true, draft: true }] })).toMatch(
      /draft.*from a fork.*no checks/s,
    )
  })
})

describe('the form', () => {
  it('needs a title and two branches', () => {
    expect(toPullInput({ ...START, title: 'Fix' }).input).toEqual({ ...START, title: 'Fix' })
    expect(Object.keys(toPullInput(START).errors!)).toEqual(['title'])
    expect(toPullInput({ ...START, title: 'Fix', head: 'main' }).errors!.base).toContain('two different')
  })

  it('leads to the one that is there already, and to no other place', () => {
    expect(existingPull({ number: 5, url: PULL.url })).toEqual({ number: 5, url: PULL.url })
    expect(existingPull({ number: 5, url: 'javascript:alert(1)' })).toBeNull()
    expect(existingPull(null)).toBeNull()
  })
})

describe('the work of a run', () => {
  const step = (output: string | null, more: object = {}) => ({ kind: 'agent', status: 'succeeded', output, ...more })
  const detail = (more: object = {}, steps: object[] = [step('Planned'), step('Login works'), step(null)]) =>
    ({
      run: { status: 'completed', prompt: 'Do it\nnow', ...more },
      steps,
      changes: { branch: 'fix/login' },
    }) as RunDetail
  const story = { key: 'DEMO-4', title: 'Login', description: 'As a user' }

  it('becomes the title and the text', () => {
    expect(pullOfRun(detail(), story, 'main')).toEqual({
      title: 'DEMO-4: Login',
      body: '## Story\n\nAs a user\n\n## What was done\n\nLogin works',
      head: 'fix/login',
      base: 'main',
      draft: false,
    })
    expect(pullOfRun(detail(), null, null)).toMatchObject({ title: 'Do it', base: '' })
    expect(pullOfRun(detail({ prompt: null }, []), null, 'main')).toMatchObject({ title: 'fix/login', body: '' })
  })

  it('is not offered before there is something to open', () => {
    expect(pullOfRun(detail({ status: 'running' }), story, 'main')).toBeNull()
    expect(pullOfRun(detail(), story, 'fix/login')).toBeNull()
    expect(pullOfRun({ ...detail(), changes: null }, story, 'main')).toBeNull()
  })

  it('is never longer than GitHub takes', () => {
    const long = pullOfRun(detail({}, [step('x'.repeat(50_000))]), { ...story, title: 'y'.repeat(300) }, 'main')!
    expect(toPullInput(long).errors).toBeUndefined()
  })
})

it('stops a merge only when it cannot work', () => {
  const stops = MERGE_STATES.filter((merge) => mergeNote({ state: 'open', merge, base: 'main' }).stops)
  expect(stops).toEqual(['conflicts', 'draft'])
  expect(mergeNote({ state: 'merged', merge: 'ready', base: 'main' })).toEqual({
    text: 'It is merged already.',
    stops: true,
  })
})
