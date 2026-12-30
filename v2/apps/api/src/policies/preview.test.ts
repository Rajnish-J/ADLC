import { randomUUID } from 'node:crypto'
import type { ChangedFile, PolicyRule } from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import { foldersOf } from './history.js'
import { previewRun, type PastRun } from './preview.js'

const file = (path: string, values: Partial<ChangedFile> = {}): ChangedFile => ({
  path,
  ...{ oldPath: null, status: 'modified', additions: 1, deletions: 0, binary: false, excluded: false },
  ...values,
})
const run = (values: Partial<PastRun> = {}): PastRun => ({
  status: 'completed',
  files: { changed: [file('src/pay.ts'), file('db/one.sql')], isCut: false },
  scans: {},
  testsGreen: true,
  gatePassed: true,
  personApproved: true,
  ...values,
})
const rule = (values: object) => ({ id: randomUUID(), effect: 'block', ...values }) as PolicyRule
const protects = (paths: string[], values: object = {}) => rule({ kind: 'protected_paths', paths, ...values })
const said = (one: PolicyRule, past: PastRun, exceptions?: Parameters<typeof previewRun>[2]) =>
  previewRun([one], past, exceptions).rules[0]

describe('A preview', () => {
  it('names the protected files that a run changed', () => {
    const db = protects(['db/'])
    expect(previewRun([db], run())).toEqual({
      effect: 'block',
      rules: [
        { ruleId: db.id, outcome: 'found', paths: ['db/one.sql'], count: 1, reason: 'It changed 1 protected file.' },
      ],
    })
    expect(previewRun([protects(['web/'])], run())).toEqual({ effect: null, rules: [] })
  })

  it('counts a file that was moved away, and not one that was copied', () => {
    const files = (status: 'renamed' | 'copied') => ({
      files: { changed: [file('new.sql', { oldPath: 'db/old.sql', status })], isCut: false },
    })
    expect(said(protects(['db/']), run(files('renamed')))).toMatchObject({ paths: ['db/old.sql'] })
    expect(said(protects(['db/']), run(files('copied')))).toBeUndefined()
  })

  it('knows the exceptions that hold now', () => {
    const db = protects(['db/'])
    const excepted = { ruleId: db.id, kind: 'protected_paths', path: 'db/one.sql' }
    expect(said(db, run(), [excepted])).toBeUndefined()
    expect(said(db, run(), [{ ...excepted, ruleId: randomUUID() }])).toBeDefined()
  })

  it('never takes what was not kept for nothing found', () => {
    const cut = run({ files: { changed: [file('a.ts')], isCut: true } })
    for (const [one, past] of [
      [protects(['db/']), run({ files: null })],
      [protects(['db/']), cut],
      [rule({ kind: 'size', maxFiles: 5 }), run({ files: null })],
      [rule({ kind: 'size', maxFiles: 5 }), cut],
      [rule({ kind: 'commands', commands: ['rm'] }), run()],
      [rule({ kind: 'dependencies' }), run()],
      [rule({ kind: 'risky_changes' }), run({ scans: { risky_changes: { paths: [], count: 0, isChecked: false } } })],
    ] as const) {
      const { effect, rules } = previewRun([one], past)
      expect(effect, one.kind).toBeNull()
      expect(rules, one.kind).toEqual([expect.objectContaining({ outcome: 'cannot_tell' })])
    }
  })

  it('goes by what was found then for new packages and risky changes', () => {
    const scans = { dependencies: { paths: ['package-lock.json'], count: 2, isChecked: true } }
    expect(said(rule({ kind: 'dependencies' }), run({ scans }))).toMatchObject({
      count: 2,
      reason: 'It had 2 new packages.',
    })
    const none = { dependencies: { paths: [], count: 0, isChecked: true } }
    expect(said(rule({ kind: 'dependencies' }), run({ scans: none }))).toBeUndefined()
  })

  it('asks for the checks only of a run that came to its end', () => {
    const checks = rule({ kind: 'required_checks', checks: ['tests_green', 'person_approved'] })
    expect(said(checks, run())).toBeUndefined()
    // No tests are not green tests.
    const missing = { testsGreen: null, personApproved: false }
    expect(said(checks, run(missing))?.reason).toBe(
      'The tests were not green at the end, and nobody approved anything.',
    )
    expect(said(checks, run({ ...missing, status: 'failed' }))).toBeUndefined()
  })

  it('has the strictest effect of what was found', () => {
    const size = (effect: string) => rule({ kind: 'size', maxFiles: 1, effect })
    expect(previewRun([size('note'), size('approval')], run()).effect).toBe('approval')
    expect(previewRun([size('note'), protects(['web/'])], run()).effect).toBe('note')
  })

  it('names no more files than fit', () => {
    const changed = Array.from({ length: 9 }, (_, at) => file(`db/${at}.sql`))
    const found = said(protects(['db/']), run({ files: { changed, isCut: false } }))
    expect([found?.paths.length, found?.count]).toEqual([5, 9])
  })
})

it('finds the folders of files', () => {
  expect(foldersOf(['b/c/one.ts', 'a.ts', 'b/two.ts', 'a/x.ts'])).toEqual(['a/', 'b/', 'b/c/'])
})
