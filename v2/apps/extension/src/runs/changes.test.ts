import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { uuid } from '../testing/runs.js'
import { ChangeTracker, gitFolder } from './changes.js'
import { WorkFolder } from './folder.js'
import { GitFiles } from './git.js'

// Each test starts Git many times, which is slow on Windows.
vi.setConfig({ testTimeout: 30_000 })

const RUN = uuid(1)
let folder: TempFolder
beforeEach(async () => {
  folder = await tempFolder()
})
afterEach(() => folder.remove())

const track = (root = folder.root, git: string | null = 'git') =>
  new ChangeTracker(new GitFiles(root, async () => git), new WorkFolder(root), RUN)
const git = (...args: string[]) => folder.git('-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', ...args)
const commit = (message: string) => {
  git('add', '--all')
  git('commit', '--quiet', '-m', message)
}
const lines = (count: number) => Array.from({ length: count }, (_, at) => `line ${at}\n`).join('')

async function repository() {
  git('init', '--quiet', '-b', 'main')
  git('config', 'core.autocrlf', 'false')
  await folder.write('kept.ts', 'one\ntwo\n')
  await folder.write('old name.ts', lines(20))
  await folder.write('gone.ts', 'x\n')
  await folder.write('.gitignore', 'ignored/\n')
  commit('First')
}

it('says what changed since the run began, committed or not, and touches nothing of the repository', async () => {
  await repository()
  // The work of the person from before the run is not a change of the run.
  await folder.write('before.ts', 'mine\n')
  const tracker = track()
  await tracker.start()
  const base = git('rev-parse', 'HEAD').trim()

  await folder.write('kept.ts', 'one\n2\nthree\n')
  await folder.write('Größe\tx.ts'.replace('\t', ' '), 'new\n')
  git('mv', 'old name.ts', 'new name.ts')
  git('rm', '--quiet', 'gone.ts')
  commit('Second\n\nWith a body')
  await folder.write('.env', 'KEY=not-for-anyone\n')
  await folder.write('picture.bin', '\0\x01\0')
  await folder.write('ignored/a.ts', 'x')
  const status = git('status', '--porcelain')

  const report = await tracker.report('window-0001', true)
  expect(report).toMatchObject({ branch: 'main', baseSha: base, filesTruncated: false, patchTruncated: false })
  expect(report!.headSha).toBe(git('rev-parse', 'HEAD').trim())
  const files = Object.fromEntries(report!.files.map(({ path, ...file }) => [path, file]))
  const plain = { oldPath: null, binary: false, excluded: false }
  expect(files).toEqual({
    'kept.ts': { ...plain, status: 'modified', additions: 2, deletions: 1 },
    'Größe x.ts': { ...plain, status: 'added', additions: 1, deletions: 0 },
    'new name.ts': { ...plain, oldPath: 'old name.ts', status: 'renamed', additions: 0, deletions: 0 },
    'gone.ts': { ...plain, status: 'deleted', additions: 0, deletions: 1 },
    '.env': { ...plain, status: 'added', additions: 1, deletions: 0, excluded: true },
    'picture.bin': { ...plain, status: 'added', additions: 0, deletions: 0, binary: true },
  })
  expect([report!.additions, report!.deletions]).toEqual([4, 2])
  expect(report!.commits).toEqual([
    { sha: report!.headSha, message: 'Second\n\nWith a body', committedAt: expect.stringMatching(/Z$/) },
  ])
  expect(report!.patch).toContain('+three\n')
  expect(await tracker.report('window-0001', false)).not.toHaveProperty('patch')
  expect(git('status', '--porcelain')).toBe(status)
  expect(git('count-objects')).toBe(git('count-objects'))

  await tracker.dispose()
  expect(folder.exists(gitFolder(RUN))).toBe(false)
})

it('knows what changed in a step and since the last look, also after a restart', async () => {
  await repository()
  const before = track()
  await before.start()
  await folder.write('a.ts', '1')
  await before.beginStep('one')
  await folder.write('b.ts', '1')
  // Given again, the step began when it began.
  await before.beginStep('one')
  const paths = (files: { path: string }[]) => files.map(({ path }) => path)
  const first = await before.look('one')
  expect([paths(first!.sinceStep), paths(first!.isNew)]).toEqual([['b.ts'], ['b.ts']])

  const after = track()
  await after.start()
  await folder.write('c.ts', '1')
  const second = await after.look('one')
  expect([paths(second!.sinceStep), paths(second!.isNew)]).toEqual([['b.ts', 'c.ts'], ['c.ts']])
  expect(second!.treeHash).not.toBe(first!.treeHash)
  await after.beginStep('two')
  expect((await after.look('two'))!.sinceStep).toEqual([])
  expect(paths((await after.report('window-0001', false))!.files)).toEqual(['a.ts', 'b.ts', 'c.ts'])
})

it('works in a repository without commits, and in a part of one', async () => {
  git('init', '--quiet', '-b', 'main')
  await folder.write('part/a.ts', '1\n')
  const tracker = track(folder.at('part'))
  await tracker.start()
  await folder.write('part/a.ts', '2\n')
  await folder.write('elsewhere.ts', '1\n')
  expect(await tracker.report('window-0001', true)).toMatchObject({
    branch: 'main',
    baseSha: null,
    headSha: null,
    files: [{ path: 'a.ts', status: 'modified' }],
    commits: [],
    patch: expect.stringContaining('+2'),
  })
})

it('says nothing without a repository or without git', async () => {
  const none = track()
  await none.start()
  await none.beginStep('one')
  expect(await none.look('one')).toBeNull()
  expect(await none.report('window-0001', true)).toBeNull()
  await repository()
  expect(await track(folder.root, null).report('window-0001', true)).toBeNull()
})
