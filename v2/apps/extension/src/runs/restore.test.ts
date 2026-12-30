import { basename, dirname, join } from 'node:path'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { SAVED_FILES_DAYS } from '@adlc/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { uuid } from '../testing/runs.js'
import { ChangeTracker } from './changes.js'
import { WorkFolder } from './folder.js'
import { GitFiles } from './git.js'
import {
  deleteFolder,
  findSaved,
  forgetOld,
  isRestored,
  oldFolders,
  refOf,
  restoreStep,
  useRestored,
} from './restore.js'

// Each test starts Git many times, which is slow on Windows.
vi.setConfig({ testTimeout: 60_000 })

const [RUN, NEXT_RUN, OTHER_RUN] = [uuid(1), uuid(2), uuid(3)]
const step = { runId: RUN, stepId: 'build-1' }
const MONTH = (SAVED_FILES_DAYS + 1) * 24 * 60 * 60 * 1000

let folder: TempFolder
beforeEach(async () => {
  folder = await tempFolder()
  git('init', '--quiet', '-b', 'main')
  git('config', 'core.autocrlf', 'false')
  await folder.write('kept.ts', 'one\n')
  await folder.write('gone.ts', 'x\n')
  await folder.write('web/page.ts', 'page\n')
  await folder.write('.gitignore', 'ignored/\n')
  commit('First')
})
afterEach(async () => {
  await rm(`${folder.root}-adlc`, { recursive: true, force: true, maxRetries: 5 })
  await folder.remove()
})

const git = (...args: string[]) => folder.git('-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', ...args)
const commit = (message: string) => {
  git('add', '--all')
  git('commit', '--quiet', '-m', message)
}
const files = (root = folder.root) => new GitFiles(root, async () => 'git')
const save = (root = folder.root, stepId = step.stepId) =>
  new ChangeTracker(files(root), new WorkFolder(root), RUN).beginStep(stepId)
/** Everything of the repository that the person sees. */
const seen = () => [
  git('status', '--porcelain'),
  git('diff', '--cached'),
  git('branch', '--all'),
  git('stash', 'list'),
  git('rev-parse', 'HEAD'),
]

async function restored(root = folder.root) {
  const found = await findSaved(files(root), step)
  const done = await restoreStep(files(root), step, found!)
  return { ...done!, read: (path: string) => readFile(join(done!.made.path, path), 'utf8') }
}

/** Work that is there when the step begins: staged, changed, deleted, new and ignored. */
async function workBefore() {
  await folder.write('kept.ts', 'staged\n')
  git('add', 'kept.ts')
  await folder.write('kept.ts', 'changed\n')
  await rm(folder.at('gone.ts'))
  await folder.write('Größe x.ts', 'new\n')
  await folder.write('ignored/a.ts', 'x')
}

it('saves the files of a step without touching anything the person sees, once per step', async () => {
  await workBefore()
  const before = seen()
  const index = await readFile(folder.at('.git/index'))
  const tracker = new ChangeTracker(files(), new WorkFolder(folder.root), RUN)
  expect(await tracker.beginStep('build-1')).toBe(true)
  expect(await tracker.beginStep('build-1')).toBe(false)
  expect(await tracker.beginStep('review/ü..lock-2')).toBe(true)
  expect(seen()).toEqual(before)
  expect(await readFile(folder.at('.git/index'))).toEqual(index)
  expect((await files().saved('refs/adlc/')).map(({ ref }) => ref).sort()).toEqual(
    [refOf(RUN, 'build-1'), refOf(RUN, 'review/ü..lock-2')].sort(),
  )
})

it('puts them into a new folder as changes, and leaves the first one alone', async () => {
  await workBefore()
  await save()
  // What the agent did after that is not in it.
  await folder.write('kept.ts', 'broken\n')
  await folder.write('later.ts', 'x\n')
  commit('Later')
  const before = seen()

  const { made, open, read } = await restored()
  expect(open).toBe(made.path)
  expect(dirname(made.path)).toBe(`${folder.root}-adlc`)
  expect([await read('kept.ts'), await read('Größe x.ts'), await read('web/page.ts')]).toEqual([
    'changed\n',
    'new\n',
    'page\n',
  ])
  for (const path of ['gone.ts', 'later.ts', 'ignored']) expect(existsSync(join(made.path, path))).toBe(false)
  const there = (...args: string[]) => git('-C', made.path, '-c', 'core.quotePath=false', ...args)
  expect(there('status', '--porcelain').trimEnd().split('\n').sort()).toEqual([
    ' D gone.ts',
    ' M kept.ts',
    '?? "Größe x.ts"',
  ])
  expect(there('branch', '--show-current').trim()).toBe(made.branch)

  expect(seen().filter((_, at) => at !== 2)).toEqual(before.filter((_, at) => at !== 2))
  expect(await folder.read('kept.ts')).toBe('broken\n')
  // It can be done again, next to the first.
  expect((await restored()).made.path).not.toBe(made.path)
})

it('opens the part of the repository that was open, and works from a folder that was made', async () => {
  const web = folder.at('web')
  await save(web)
  const { open, made } = await restored(web)
  expect(open).toBe(join(made.path, 'web'))
  await save(open, 'build-2')
  const found = await findSaved(files(open), { runId: RUN, stepId: 'build-2' })
  expect(dirname(found!.path)).toBe(`${folder.root}-adlc`)
})

it('says when there is nothing to restore, and that submodules are not', async () => {
  expect(await findSaved(files(), step)).toBeNull()
  await save()
  expect((await findSaved(files(), step))!.hasSubmodules).toBe(false)
  const library = await tempFolder()
  try {
    library.git('init', '--quiet')
    library.git('-c', 'user.name=Ada', '-c', 'user.email=a@example.com', 'commit', '--allow-empty', '-qm', 'x')
    git('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', library.root, 'library')
    commit('With a submodule')
    await save(folder.root, 'build-2')
    const second = { runId: RUN, stepId: 'build-2' }
    const found = await findSaved(files(), second)
    expect(found!.hasSubmodules).toBe(true)
    const done = await restoreStep(files(), second, found!)
    expect(await readFile(join(done!.open, 'kept.ts'), 'utf8')).toBe('one\n')
  } finally {
    await library.remove()
  }
})

it('saves nothing without a commit, without git and outside of a repository', async () => {
  const empty = await tempFolder()
  try {
    await empty.write('a.ts', 'x')
    expect(await save(empty.root)).toBe(false)
    empty.git('init', '--quiet')
    expect(await save(empty.root, 'build-2')).toBe(false)
    const without = new GitFiles(folder.root, async () => null)
    expect(await new ChangeTracker(without, new WorkFolder(folder.root), RUN).beginStep('build-1')).toBe(false)
  } finally {
    await empty.remove()
  }
})

it('leaves nothing behind when git cannot make the folder', async () => {
  await save()
  const found = (await findSaved(files(), step))!
  await mkdir(found.path, { recursive: true })
  await writeFile(join(found.path, 'mine.txt'), 'mine')
  expect(await restoreStep(files(), step, found)).toBeNull()
  expect(await readFile(join(found.path, 'mine.txt'), 'utf8')).toBe('mine')
  expect(git('branch').trim()).toBe('* main')
})

it('gives a restored folder to one run only', async () => {
  await save()
  const work = new WorkFolder((await restored()).open)
  expect(await isRestored(new WorkFolder(folder.root), step, NEXT_RUN)).toBe(false)
  expect(await isRestored(work, { ...step, stepId: 'build-2' }, NEXT_RUN)).toBe(false)
  expect(await isRestored(work, step, NEXT_RUN)).toBe(true)
  await useRestored(work, NEXT_RUN)
  expect(await isRestored(work, step, NEXT_RUN)).toBe(true)
  expect(await isRestored(work, step, OTHER_RUN)).toBe(false)
  await work.write('.adlc/restored.json', '{ broken')
  expect(await isRestored(work, step, NEXT_RUN)).toBe(false)
})

describe('Cleaning up', () => {
  it('forgets the files of steps after a month', async () => {
    await save()
    await forgetOld(files())
    expect(await files().saved('refs/adlc/')).toHaveLength(1)
    await forgetOld(files(), Date.now() + MONTH)
    expect(await files().saved('refs/adlc/')).toEqual([])
    expect(git('branch').trim()).toBe('* main')
  })

  it('knows which old folders changed, and keeps commits when a folder is deleted', async () => {
    await workBefore()
    await save()
    const [same, changed, committed, gone] = [await restored(), await restored(), await restored(), await restored()]
    await writeFile(join(changed.made.path, 'kept.ts'), 'more work\n')
    git('-C', committed.made.path, 'commit', '--quiet', '--all', '-m', 'Work')
    await rm(gone.made.path, { recursive: true, maxRetries: 5 })
    const all = [same, changed, committed, gone].map(({ made }) => made)
    expect(await oldFolders(files(), all)).toEqual({ recent: all.slice(0, 3), old: [] })
    const { old, recent } = await oldFolders(files(), all, Date.now() + MONTH)
    expect(recent).toEqual([])
    expect(old.map(({ hasChanges }) => hasChanges)).toEqual([false, true, false])

    for (const { made } of old) expect(await deleteFolder(files(), made)).toBe(true)
    expect(existsSync(`${folder.root}-adlc`)).toBe(false)
    const branches = git('branch', '--format=%(refname:short)').trim().split('\n')
    expect(branches).toContain(committed.made.branch)
    expect(branches).not.toContain(same.made.branch)
    expect(await folder.read('kept.ts')).toBe('changed\n')
    expect(basename(same.made.path)).toBe(same.made.branch.replace('adlc/', ''))
  })
})
