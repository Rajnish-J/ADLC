import { expect, it, vi } from 'vitest'
import type { RunFacts } from '../runs/changes.js'
import { holesIn, scanPackages } from './packages.js'
import type { RunProgram } from './programs.js'

const lockOf = (...names: string[]) => {
  const direct = names.filter((name) => !name.startsWith('~')).map((name) => name.split('@') as [string, string])
  return JSON.stringify({
    packages: Object.fromEntries([
      ['', { dependencies: Object.fromEntries(direct) }],
      ...names
        .map((name) => name.replace('~', '').split('@'))
        .map(([name, version]) => [`node_modules/${name}`, { version }]),
    ]),
  })
}
type Texts = Record<string, [string | null, string | null]>
const factsOf = (texts: Texts): RunFacts => ({
  files: Object.entries(texts).map(([path, [old, now]]) => ({
    path,
    oldPath: null,
    digest: now === null ? 'deleted' : 'd',
    isNew: old === null,
    isBinary: false,
  })),
  added: [],
  root: '/shop',
  prefix: '',
  textAt: async (when, path) => texts[path]?.[when === 'start' ? 0 : 1] ?? null,
  addedIn: async () => [],
})
const hole = (name: string, title = 'Runs code') => ({
  nodes: [`node_modules/${name}`],
  via: [{ title, severity: 'high' }, 'another'],
})
const saying = (vulnerabilities: object) =>
  vi.fn<RunProgram>(async () => ({ code: 1, output: JSON.stringify({ vulnerabilities }) }))
const scan = (texts: Texts, run: RunProgram = saying({}), audits = new Map()) =>
  scanPackages(factsOf(texts), run, audits)

it('finds the packages that are new, those that the project asked for first', async () => {
  const run = saying({})
  const found = await scan(
    { 'web/package-lock.json': [lockOf('old@1.0.0'), lockOf('old@1.0.0', '~deep@2.0.0', 'left@1.3.0')] },
    run,
  )
  expect(found).toEqual({
    scan: 'dependencies',
    problem: null,
    count: 2,
    findings: [
      { path: 'web/package-lock.json', line: null, kind: 'new-package', text: 'left 1.3.0', fingerprint: 'npm:left' },
      {
        path: 'web/package-lock.json',
        line: null,
        kind: 'new-package',
        text: 'deep 2.0.0, needed by another package',
        fingerprint: 'npm:deep',
      },
    ],
  })
  expect(run).toHaveBeenCalledExactlyOnceWith(
    'npm',
    expect.arrayContaining(['audit', '--json']),
    expect.stringMatching(/shop.web$/),
    30_000,
  )
})

it('finds a known hole of a new version, and not one that was there before', async () => {
  const run = saying({ old: hole('old'), up: hole('up'), also: { nodes: ['node_modules/also'], via: ['up'] } })
  const texts: Texts = { 'package-lock.json': [lockOf('old@1.0.0', 'up@1.0.0'), lockOf('old@1.0.0', 'up@2.0.0')] }
  const audits = new Map()
  for (let step = 0; step < 2; step++) {
    expect((await scan(texts, run, audits)).findings).toEqual([
      {
        path: 'package-lock.json',
        line: null,
        kind: 'known-hole',
        text: 'up 2.0.0: Runs code (high)',
        fingerprint: 'npm:up@2.0.0',
      },
    ])
  }
  // The next step does not ask again for the same file.
  expect(run).toHaveBeenCalledOnce()
})

it.each<[string, RunProgram]>([
  ['is not installed', async () => null],
  ['has no connection', async () => ({ code: 1, output: '{"error":{"code":"ENOTFOUND"}}' })],
  ['breaks', async () => ({ code: null, output: '' })],
])('says that it was not checked when the audit %s', async (_why, run) => {
  const found = await scan({ 'package-lock.json': [null, lockOf('left@1.3.0')] }, run)
  expect(found).toMatchObject({ problem: 'The audit of package-lock.json did not work.', count: 1 })
})

it('asks for no audit when nothing is new', async () => {
  const run = saying({})
  expect(await scan({ 'package-lock.json': [lockOf('a@1.0.0', 'b@1.0.0'), lockOf('a@1.0.0')] }, run)).toMatchObject({
    problem: null,
    count: 0,
  })
  expect(await scan({ 'package-lock.json': [lockOf('a@1.0.0'), null] }, run)).toMatchObject({ problem: null, count: 0 })
  expect(run).not.toHaveBeenCalled()
})

it('says what it cannot read or look up', async () => {
  expect((await scan({ 'bun.lock': ['', 'x'] })).problem).toBe('New packages in bun.lock cannot be found yet.')
  expect((await scan({ 'package-lock.json': ['{}', '<<<<<<< HEAD'] })).problem).toBe(
    'package-lock.json could not be read.',
  )
  const go = await scan({ 'go.mod': ['', 'require github.com/a/b v1.2.3\n'] })
  expect(go).toMatchObject({ problem: 'Known holes of the packages in go.mod were not looked up.', count: 1 })
})

it('finds what a package.json asks for before it is in a lock file', async () => {
  const [before, after] = [
    { dependencies: { a: '1' } },
    { dependencies: { a: '2', left: '^1', '@shop/ui': 'workspace:*' } },
  ]
  const manifest: [string, string] = [JSON.stringify(before), JSON.stringify(after)]
  expect((await scan({ 'package.json': manifest })).findings).toMatchObject([
    { path: 'package.json', kind: 'new-package', text: 'left ^1, not in a lock file', fingerprint: 'npm:left' },
  ])
  const both = await scan({
    'package.json': manifest,
    'package-lock.json': [lockOf('a@1.0.0'), lockOf('a@1.0.0', 'left@1.3.0')],
  })
  expect(both.findings.map(({ path }) => path)).toEqual(['package-lock.json'])
})

it('reads the audit of pnpm', () => {
  const advisories = { 1: { module_name: 'up', title: 'Runs code', severity: 'low', findings: [{ version: '2.0.0' }] } }
  expect(holesIn(JSON.stringify({ advisories }), '')).toEqual([
    { name: 'up', version: '2.0.0', title: 'Runs code', severity: 'low' },
  ])
  expect(holesIn('Not JSON', '')).toBeNull()
  expect(holesIn('{}', '')).toBeNull()
})
