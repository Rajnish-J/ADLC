import type { Actor, GitConnection, ProjectRepository, RepoDraftSummary } from '@adlc/contracts'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import {
  branchToShow,
  codeHref,
  commitBlock,
  conflictPaths,
  controlsOf,
  editKey,
  foldersOf,
  gitHubHref,
  hasUnsaved,
  isDirty,
  loadFailure,
  locationOf,
  mayBeCommitted,
  reasonNotShown,
  toBranchInput,
  toCommitInput,
  toLinkInput,
  usableConnections,
  withoutSaved,
  type Branch,
  type Sync,
} from './code.ts'
import { NoRepository, RepositoryBar } from './RepositoryBar.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({}) }))

const html = (element: ReactElement) => renderToStaticMarkup(element)
const actor = (projectRole: Actor['projectRole'], orgRole: Actor['orgRole'] = 'member'): Actor => ({
  userId: 'me',
  orgRole,
  projectRole,
})
const bar = (who: Actor, more: Partial<ProjectRepository> = {}) => {
  const repository = {
    owner: 'octo',
    name: 'hello',
    defaultBranch: null,
    lastSyncedAt: null,
    status: 'failed',
    lastError: 'No access.',
    ...more,
  } as ProjectRepository
  return html(createElement(RepositoryBar, { projectKey: 'DEMO', repository, controls: controlsOf(who) }))
}

it('says so when no repository is linked', () => {
  for (const manage of [true, false]) {
    expect(html(createElement(NoRepository, { manage }))).toContain('No repository linked')
  }
})

it('shows the linked repository, and why its sync failed', () => {
  const shown = bar(actor('viewer'))
  for (const text of ['octo/hello', 'not synced yet', '>failed<', 'No access.']) expect(shown).toContain(text)
})

it.each<[Actor, boolean, boolean]>([
  [actor(null, 'org_admin'), true, true],
  [actor('owner'), true, true],
  [actor('lead'), true, false],
  [actor('developer'), true, false],
  [actor('viewer'), false, false],
])('lets %o sync: %s, unlink: %s', (who, sync, unlink) => {
  const shown = bar(who)
  expect([shown.includes(' Sync</button>'), shown.includes('Unlink</button>')]).toEqual([sync, unlink])
})

it('does not start a second sync', () => {
  expect(bar(actor('owner'), { status: 'syncing' })).toMatch(/<button[^>]*disabled=""[^>]*>.*Syncing\.\.\./)
})

it('reads the address and writes it back', () => {
  const seen = { blob: 'a'.repeat(40), commit: 'b'.repeat(40) }
  const location = { branch: 'fix/login', path: 'src/a b.ts', changes: true, lines: { start: 20, end: 88 }, seen }
  const href = codeHref('DEMO', location)
  expect(href).toMatch(/^\/projects\/DEMO\/code\?/)
  expect(locationOf(Object.fromEntries(new URL(href, 'http://localhost').searchParams))).toEqual(location)
  expect(codeHref('DEMO', {})).toBe('/projects/DEMO/code')
})

it('ignores an address that names no file', () => {
  for (const path of ['../secret', '/etc/passwd', '', ['a', 'b']]) {
    expect(locationOf({ path, branch: 'a b', view: 'changes', lines: '1-2' })).toEqual({
      branch: null,
      path: null,
      changes: false,
      lines: null,
      seen: null,
    })
  }
})

it('ignores lines that cannot be', () => {
  const lines = (text: string) => locationOf({ path: 'a.ts', lines: text }).lines
  expect(lines('7')).toEqual({ start: 7, end: 7 })
  for (const text of ['0', '9-2', '1-', 'x', '1-2-3', '99999999']) expect(lines(text)).toBeNull()
})

it('leads to a file on GitHub as it was', () => {
  const repository = { owner: 'octo', name: 'shop' }
  expect(gitHubHref(repository, 'abc', 'src/a b#.ts', { start: 20, end: 88 })).toBe(
    'https://github.com/octo/shop/blob/abc/src/a%20b%23.ts#L20-L88',
  )
  expect(gitHubHref(repository, 'abc', 'a.ts', { start: 4, end: 4 })).toMatch(/a\.ts#L4$/)
  expect(gitHubHref(repository, 'abc', 'a.ts', null)).toMatch(/a\.ts$/)
})

const branch = (name: string, isDefault = false) => ({ name, isDefault }) as Branch

it('picks the branch to show', () => {
  const branches = [branch('dev'), branch('main', true)]
  expect(branchToShow(branches, null, 'dev')?.name).toBe('dev')
  expect(branchToShow(branches, null, null)?.name).toBe('main')
  expect(branchToShow([branch('dev')], null, 'gone')?.name).toBe('dev')
  expect(branchToShow(branches, 'gone', 'main')).toBeNull()
  expect(branchToShow([], null, 'main')).toBeNull()
})

it('explains why files are missing, from the last sync of the branch only', () => {
  const sync = (status: string, error: string | null = null) => ({ branch: 'dev', status, error }) as Sync
  expect(loadFailure([sync('failed', 'Too large.')], 'dev')).toBe('Too large.')
  expect(loadFailure([sync('failed')], 'dev')).toMatch(/could not be loaded/)
  expect(loadFailure([sync('queued'), sync('failed', 'Old.')], 'dev')).toBeNull()
  expect(loadFailure([sync('failed', 'Too large.')], 'main')).toBeNull()
})

it('names the folders of a path', () => {
  expect(foldersOf('src/lib/a.ts')).toEqual(['src', 'src/lib'])
  expect(foldersOf('README.md')).toEqual([])
})

it('says why a file is not shown', () => {
  for (const status of ['stored', null] as const) expect(reasonNotShown(status)).toBeNull()
  for (const status of ['binary', 'too_large', 'non_utf8', 'secret', 'submodule', 'symlink'] as const) {
    expect(reasonNotShown(status)).toMatch(/^This /)
  }
})

const edit = (text: string, savedText = 'old') => ({ baseBlobSha: 'sha', text, savedText })

it('knows what is not saved, and never drops it', () => {
  expect([isDirty(undefined), isDirty(edit('old')), isDirty(edit('new'))]).toEqual([false, false, true])
  const edits = {
    [editKey('main', 'a')]: edit('old'),
    [editKey('main', 'b')]: edit('new'),
    [editKey('dev', 'a')]: edit('old'),
  }
  expect(hasUnsaved(edits)).toBe(true)
  const left = withoutSaved(edits, 'main', ['a', 'b'])
  expect(Object.keys(left)).toEqual(['main:b', 'dev:a'])
})

it('blocks a draft that changed on the branch, or that has unsaved text', () => {
  const draft = { branch: 'main', path: 'a', conflictBlobSha: null } as RepoDraftSummary
  expect(commitBlock(draft, {})).toBeNull()
  expect(commitBlock(draft, { 'main:a': edit('new') })).toMatch(/not saved/)
  expect(commitBlock({ ...draft, conflictBlobSha: 'other' }, {})).toMatch(/Changed on the branch/)
})

it('checks a commit', () => {
  expect(toCommitInput('main', { message: ' Fix ', paths: ['a'] }).input).toMatchObject({
    branch: 'main',
    paths: ['a'],
  })
  const none = toCommitInput('main', { message: ' ', paths: [] }).errors
  expect(Object.keys(none!).sort()).toEqual(['message', 'paths'])
  const many = Array.from({ length: 51 }, (_, i) => `f${i}`)
  expect(toCommitInput('main', { message: 'Fix', paths: many }).errors).toHaveProperty('paths')
})

it('lists the files of a conflict, and nothing for other details', () => {
  for (const details of [null, 'x', [{ no: 'path' }]]) expect(conflictPaths(details)).toEqual([])
})

it('warns that a commit may be there only when GitHub was asked', () => {
  expect(mayBeCommitted({ refused: false, code: null })).toBe(true)
  expect(mayBeCommitted({ refused: false, code: 'github_unreachable' })).toBe(true)
  expect(mayBeCommitted({ refused: false, code: 'github_sign_in_not_configured' })).toBe(false)
  expect(mayBeCommitted({ refused: true, code: 'commit_conflict' })).toBe(false)
})

it('checks a new branch', () => {
  expect(toBranchInput('main', { name: 'fix/login' }).input).toEqual({ name: 'fix/login', from: 'main' })
  for (const name of ['', 'a b', '-x']) expect(toBranchInput('main', { name }).errors, name).toHaveProperty('name')
})

it('checks a link, and leaves out what is empty', () => {
  const values = { url: 'https://github.com/octocat/hello-world', defaultBranch: ' ', connectionId: null }
  const { input } = toLinkInput(values)
  expect(input).toBeDefined()
  expect(input).not.toHaveProperty('defaultBranch')
  expect(input).not.toHaveProperty('connectionId')
  expect(toLinkInput({ ...values, url: 'hello' }).errors).toHaveProperty('url')
})

it('offers only connections that work', () => {
  const connection = (id: string, revokedAt: string | null, expiresAt: string | null) =>
    ({ id, revokedAt, expiresAt }) as GitConnection
  const all = [
    connection('forever', null, null),
    connection('later', null, '2030-01-01T00:00:00.000Z'),
    connection('expired', null, '2020-01-01T00:00:00.000Z'),
    connection('revoked', '2020-01-01T00:00:00.000Z', null),
  ]
  expect(usableConnections(all, Date.parse('2025-01-01')).map(({ id }) => id)).toEqual(['forever', 'later'])
})
