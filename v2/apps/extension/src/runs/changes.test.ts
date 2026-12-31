import { utimes } from 'node:fs/promises'
import { resolve } from 'node:path'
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

it('knows everything that changed in the whole repository since the run began, for its rules', async () => {
  // Git writes such a name with escapes. Windows does not allow the quotation marks.
  const special = process.platform === 'win32' ? 'with ü.ts' : 'with "quote" and ü.ts'
  await repository()
  await folder.write('part/a.ts', 'a\n')
  await folder.write('.gitattributes', '*.lock -diff\n')
  commit('Parts')
  const tracker = track(folder.at('part'))
  await tracker.start()
  await tracker.beginStep('one')
  await folder.write('part/a.ts', 'a\nb\n++ c\n')
  await folder.write('kept.ts', 'zero\none\ntwo\nthree')
  await folder.write(special, 'z\n')
  await folder.write('two words.ts', 'y\n')
  await folder.write('a.lock', 'locked\n')
  await folder.write('picture.bin', '\0\x01\0')
  git('mv', 'old name.ts', 'new name.ts')
  git('rm', '--quiet', 'gone.ts')

  const facts = (await tracker.facts())!
  expect(facts.root).toBe(resolve(git('rev-parse', '--show-toplevel').trim()))
  expect(Object.fromEntries(facts.files.map(({ path, oldPath, isBinary }) => [path, [oldPath, isBinary]]))).toEqual({
    'a.lock': [null, true],
    'gone.ts': [null, false],
    'kept.ts': [null, false],
    'new name.ts': ['old name.ts', false],
    'part/a.ts': [null, false],
    'picture.bin': [null, true],
    'two words.ts': [null, false],
    [special]: [null, false],
  })
  expect(Object.fromEntries(facts.added!.map(({ path, parts }) => [path, parts]))).toEqual({
    'kept.ts': [
      { line: 1, text: 'zero' },
      { line: 4, text: 'three' },
    ],
    'part/a.ts': [{ line: 2, text: 'b\n++ c' }],
    'two words.ts': [{ line: 1, text: 'y' }],
    [special]: [{ line: 1, text: 'z' }],
  })
  expect(await facts.addedIn(['a.lock'])).toEqual([
    { path: 'a.lock', parts: [{ line: 1, text: 'locked' }], removed: [] },
  ])
  expect(facts.files.filter(({ isNew }) => isNew).map(({ path }) => path)).not.toContain('new name.ts')
  expect(facts.files.find(({ path }) => path === 'a.lock')?.isNew).toBe(true)
  expect([await facts.textAt('start', 'part/a.ts'), await facts.textAt('now', 'part/a.ts')]).toEqual([
    'a\n',
    'a\nb\n++ c\n',
  ])
  expect(await facts.textAt('start', 'a.lock')).toBeNull()
})

it('knows which lines are gone, and where', async () => {
  await repository()
  await folder.write('kept.ts', 'one\ntwo\nthree\nfour\n')
  const tracker = track()
  await tracker.start()
  await folder.write('kept.ts', 'one\nthree\n4\n')
  expect((await tracker.facts())!.added).toEqual([
    {
      path: 'kept.ts',
      parts: [{ line: 3, text: '4' }],
      removed: [
        { line: 1, text: 'two' },
        { line: 3, text: 'four' },
      ],
    },
  ])
})

it('gives the same content the same digest in one run, and another one in every other run', async () => {
  await repository()
  const digests = async (tracker: ChangeTracker) =>
    Object.fromEntries((await tracker.facts())!.files.map(({ path, digest }) => [path, digest]))
  const tracker = track()
  await tracker.start()
  await folder.write('kept.ts', 'new\n')
  await folder.write('same.ts', 'new\n')
  git('rm', '--quiet', 'gone.ts')
  const first = await digests(tracker)
  expect(first['gone.ts']).toBe('deleted')
  expect(first['kept.ts']).toMatch(/^[0-9a-f]{64}$/)
  // Also after a restart of VS Code.
  expect(await digests(track())).toEqual(first)
  await folder.write('kept.ts', 'newer\n')
  const second = await digests(tracker)
  expect(second['kept.ts']).not.toBe(first['kept.ts'])
  expect(second['same.ts']).toBe(first['same.ts'])

  git('checkout', '--quiet', 'HEAD', '--', '.')
  await folder.write('same.ts', 'x\n')
  const other = new ChangeTracker(new GitFiles(folder.root, async () => 'git'), new WorkFolder(folder.root), uuid(2))
  await other.start()
  await folder.write('same.ts', 'new\n')
  expect((await digests(other))['same.ts']).not.toBe(first['same.ts'])
})

it.each(['--assume-unchanged', '--skip-worktree'])(
  'sees a change that git was told to overlook with %s',
  async (flag) => {
    await repository()
    const tracker = track()
    await tracker.start()
    git('update-index', flag, 'kept.ts')
    await folder.write('kept.ts', 'hidden\n')
    const before = git('ls-files', '-v')
    expect((await tracker.facts())!.files.map(({ path }) => path)).toEqual(['kept.ts'])
    // The index of the person stays as it is.
    expect(git('ls-files', '-v')).toBe(before)
  },
)

it('knows nothing for the rules without a repository', async () => {
  expect(await track().facts()).toBeNull()
  expect(await new GitFiles(folder.root, async () => 'git').isReady()).toBe(false)
  await repository()
  expect(await track(folder.root, null).facts()).toBeNull()
  expect(await new GitFiles(folder.root, async () => null).isReady()).toBe(false)
  expect(await new GitFiles(folder.root, async () => 'git').isReady()).toBe(true)
})

it('sees a change that leaves the size the same, made in the same moment as the checkout', async () => {
  await repository()
  // Git knows the size and the time of the file. That it is as old as the index is the only sign that it may have changed.
  git('config', 'core.trustctime', 'false')
  const then = new Date(Date.now() - 10_000)
  const [file, index] = ['kept.ts', '.git/index'].map((name) => resolve(folder.root, name)) as [string, string]
  await utimes(file, then, then)
  git('update-index', '--refresh')
  await utimes(index, then, then)
  const tracker = track()
  await tracker.start()
  await folder.write('kept.ts', 'one\nTWO\n')
  await utimes(file, then, then)

  const report = await tracker.report('window-0001', false)
  expect(report!.files.map(({ path }) => path)).toEqual(['kept.ts'])
})
