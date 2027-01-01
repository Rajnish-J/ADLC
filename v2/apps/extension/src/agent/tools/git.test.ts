import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tempFolder, type TempFolder } from '../../testing/folder.js'
import { AgentFolder } from '../paths.js'
import type { Shell } from '../shell.js'
import { gitTools } from './git.js'

let folder: TempFolder
let shell: Shell
beforeEach(async () => {
  folder = await tempFolder()
  folder.git('init', '--quiet', '--initial-branch=main')
  folder.git('config', 'user.name', 'Devi Developer')
  folder.git('config', 'user.email', 'devi@example.com')
  folder.git('config', 'core.autocrlf', 'false')
  await folder.write('a.txt', 'one\ntwo\nthree\n')
  folder.git('add', 'a.txt')
  folder.git('commit', '--quiet', '-m', 'First')
  shell = { folder: await AgentFolder.open(folder.root), git: async () => 'git' }
})
afterEach(() => folder.remove())

const signal = new AbortController().signal
async function prepare(name: string, input: object = {}) {
  const tool = gitTools(shell).find((one) => one.name === name)!
  const call = await tool.prepare(tool.input.parse(input), signal)
  // Whatever can change something says so, or asks.
  expect(!tool.changes || call.isReading || call.question !== undefined).toBe(true)
  return call
}
const run = async (name: string, input: object = {}) => (await prepare(name, input)).run(signal)
const detailOf = async (name: string, input: object = {}) => {
  const { question } = await prepare(name, input)
  return question?.kind === 'other' ? question : null
}

describe('reading', () => {
  it('shows the state, and changes that are not staged or are', async () => {
    expect(await run('git_status')).toBe('## main\nNothing is changed.')
    expect(await run('git_diff')).toBe('There are no such changes.')
    await folder.write('a.txt', 'one\n2\nthree\n')
    await folder.write('new.txt', 'x')
    expect(await run('git_status')).toBe('## main\n M a.txt\n?? new.txt')
    expect(await run('git_diff')).toContain('-two\n+2')
    expect(await run('git_diff', { only_names: true })).not.toContain('+2')
    folder.git('add', 'a.txt')
    expect(await run('git_diff')).toBe('There are no such changes.')
    expect(await run('git_diff', { staged: true })).toContain('+2')
    expect(await run('git_diff', { from: 'HEAD', path: 'new.txt' })).toBe('There are no such changes.')
  })

  it('shows commits, and files as they were', async () => {
    await folder.write('a.txt', 'one\n')
    await folder.write('src/b.txt', 'b\n')
    folder.git('add', '.')
    folder.git('commit', '--quiet', '-m', 'Second\n\nWith more.')
    expect(await run('git_log')).toMatch(/^\w{7,} \d{4}-\d\d-\d\d Devi Developer: Second\n\w+ .*: First$/)
    expect(await run('git_log', { path: 'src', limit: 5 })).not.toContain('First')
    const shown = await run('git_show')
    expect(shown).toMatch(/Author: Devi Developer\n[^]*With more\.[^]*-two/)
    expect(shown).not.toContain('devi@example.com')
    expect(await run('git_show', { path: 'src' })).not.toContain('-two')
    expect(await run('git_show', { commit: 'HEAD~1' })).toContain('+three')
    expect(await run('git_show', { commit: 'HEAD~1', path: 'a.txt', as_it_was: true })).toBe('one\ntwo\nthree')
    await expect(run('git_show', { commit: 'HEAD~1', path: 'src/b.txt', as_it_was: true })).rejects.toThrow('no file')
    expect(await run('git_diff', { from: 'HEAD~1', to: 'HEAD' })).toContain('-two')
  })

  it('shows a merge by what it brought', async () => {
    folder.git('switch', '--quiet', '-c', 'side')
    await folder.write('side.txt', 'from the side\n')
    folder.git('add', '.')
    folder.git('commit', '--quiet', '-m', 'Side')
    folder.git('switch', '--quiet', 'main')
    folder.git('merge', '--quiet', '--no-ff', '-m', 'Merge', 'side')
    expect(await run('git_show')).toContain('+from the side')
  })

  it('says who changed a line', async () => {
    const found = await run('git_blame', { path: 'a.txt', start_line: 2, end_line: 2 })
    expect(found).toMatch(/Devi Developer \d{4}-\d\d-\d\d 2\) two$/)
    await expect(run('git_blame', { path: 'a.txt', start_line: 3, end_line: 1 })).rejects.toThrow('after end_line')
    await folder.write('new.txt', 'x')
    await expect(run('git_blame', { path: 'new.txt' })).rejects.toThrow('Git knows nothing')
  })

  it('keeps files with secrets closed', async () => {
    await folder.write('.env', 'A=first-value\n')
    folder.git('add', '-f', '.env')
    folder.git('commit', '--quiet', '-m', 'Oh no')
    await folder.write('.env', 'A=second-value\n')
    await folder.write('a.txt', 'changed\n')
    const found = [await run('git_diff'), await run('git_show'), await run('git_diff', { from: 'HEAD~1' })].join('\n')
    expect(found).not.toMatch(/first-value|second-value/)
    expect(found).toContain('+changed')
    expect(found).toContain('usually hold secrets: .env')
    // Under another name, it is still the same content.
    folder.git('mv', '.env', 'plain.txt')
    expect(await run('git_diff', { staged: true })).not.toContain('-A=')
    await expect(run('git_show', { path: '.env', as_it_was: true })).rejects.toThrow('secrets')
  })

  it.each([
    ['git_diff', { from: '--output=x' }],
    ['git_diff', { from: 'HEAD', to: '-O' }],
    ['git_diff', { from: 'HEAD..main' }],
    ['git_show', { commit: 'HEAD:.env' }],
    ['git_show', { commit: '--all' }],
    ['git_log', { from: '-1' }],
    ['git_branch', { create: 'x', from: '--force' }],
  ])('refuses an option in place of a commit: %s %j', async (name, input) => {
    await expect(run(name, input)).rejects.toThrow('is no name of one commit')
  })

  it.each([
    ['git_status', { path: '../x' }],
    ['git_diff', { path: '/etc' }],
    ['git_log', { path: '..' }],
    ['git_blame', { path: '../a.txt' }],
    ['git_add', { paths: ['a.txt', '../a.txt'] }],
  ])('refuses a path outside: %s %j', async (name, input) => {
    await expect(run(name, input)).rejects.toThrow('is refused')
  })

  it('takes a path with the sign of an option for a path', async () => {
    await folder.write('--output=stolen', 'x')
    expect(await run('git_status', { path: '--output=stolen' })).toContain('?? --output=stolen')
    await run('git_add', { paths: ['--output=stolen'] })
    expect(await run('git_diff', { staged: true, path: '--output=stolen' })).toContain('+x')
    expect(folder.exists('stolen')).toBe(false)
  })

  it('says when there is no git or no repository', async () => {
    await expect(
      run('git_status')
        .then(() => (shell.git = async () => null))
        .then(() => run('git_status')),
    ).rejects.toThrow('Git was not found')
    const other = await tempFolder()
    shell = { folder: await AgentFolder.open(other.root), git: async () => 'git' }
    await expect(run('git_status')).rejects.toThrow('no git repository')
    await other.remove()
  })
})

describe('git_add and git_commit', () => {
  it('stages the named files, and commits after showing who, what and which', async () => {
    await folder.write('a.txt', 'changed\n')
    await folder.write('src/b.ts', 'b\n')
    await folder.write('src/[c].ts', 'c\n')
    await folder.write('other.txt', 'other\n')
    expect(await detailOf('git_add', { paths: ['a.txt', 'src'] })).toEqual({
      kind: 'other',
      title: 'Stage these 3 files?',
      detail: 'a.txt\nsrc/[c].ts\nsrc/b.ts',
    })
    await run('git_add', { paths: ['a.txt', 'src'] })
    expect(await run('git_status')).toContain('?? other.txt')
    expect(await detailOf('git_commit', { message: 'Add b\n\nIt was missing.' })).toEqual({
      kind: 'other',
      title: 'Commit as Devi Developer <devi@example.com>?',
      detail: 'Add b\n\nIt was missing.\n\nM a.txt\nA src/[c].ts\nA src/b.ts',
    })
    await run('git_commit', { message: 'Add b\n\nIt was missing.' })
    expect(folder.git('log', '-1', '--format=%an %ae %B').trim()).toBe(
      'Devi Developer devi@example.com Add b\n\nIt was missing.',
    )
    expect(await run('git_status')).toBe('## main\n?? other.txt')
  })

  it('stages a file that is gone', async () => {
    folder.git('rm', '--quiet', '--cached', 'a.txt')
    folder.git('reset', '--quiet')
    await import('node:fs/promises').then(({ rm }) => rm(folder.at('a.txt')))
    await run('git_add', { paths: ['a.txt'] })
    expect(await run('git_status')).toContain('D  a.txt')
  })

  it('does not stage or commit secrets', async () => {
    await folder.write('conf/.env', 'A=1')
    await expect(run('git_add', { paths: ['.env'] })).rejects.toThrow('secrets')
    await expect(run('git_add', { paths: ['conf'] })).rejects.toThrow('not staged: conf/.env')
    folder.git('add', '-f', 'conf/.env')
    await expect(run('git_commit', { message: 'x' })).rejects.toThrow('usually hold secrets: conf/.env')
  })

  it('does not commit something else than was shown', async () => {
    await expect(run('git_commit', { message: 'x' })).rejects.toThrow('Nothing is staged')
    await folder.write('a.txt', 'shown\n')
    folder.git('add', 'a.txt')
    const call = await prepare('git_commit', { message: 'x' })
    await folder.write('a.txt', 'another\n')
    folder.git('add', 'a.txt')
    await expect(call.run(signal)).rejects.toThrow('changed after the person was asked')
  })

  it('says what a hook has against it', async () => {
    await folder.write('.git/hooks/pre-commit', '#!/bin/sh\necho "the linter is unhappy"\nexit 1\n')
    await import('node:fs/promises').then(({ chmod }) => chmod(folder.at('.git/hooks/pre-commit'), 0o755))
    await folder.write('a.txt', 'x\n')
    folder.git('add', 'a.txt')
    await expect(run('git_commit', { message: 'x' })).rejects.toThrow(/was not made[^]*the linter is unhappy/)
  })

  it('needs the name of the person', async () => {
    folder.git('config', '--unset', 'user.name')
    folder.git('config', '--unset', 'user.email')
    folder.git('config', 'user.useConfigOnly', 'true')
    shell.env = { ...process.env, GIT_CONFIG_GLOBAL: folder.at('none'), GIT_CONFIG_NOSYSTEM: '1' }
    await folder.write('a.txt', 'x\n')
    folder.git('add', 'a.txt')
    await expect(run('git_commit', { message: 'x' })).rejects.toThrow('does not know the name of the person')
  })
})

describe('git_branch', () => {
  it('lists branches, and makes one with the changes that are there', async () => {
    await folder.write('a.txt', 'changed\n')
    expect(await run('git_branch', { create: 'feature/x' })).toContain('new branch feature/x')
    expect(await run('git_branch')).toMatch(/\* feature\/x \w+/)
    expect(await run('git_status')).toContain(' M a.txt')
    await expect(run('git_branch', { create: 'main' })).rejects.toThrow('already')
  })

  it('takes no name that is an option', async () => {
    await expect(run('git_branch', { create: '-D' })).rejects.toThrow()
    await expect(run('git_branch', { create: '--force' })).rejects.toThrow()
  })
})

describe('git_stash', () => {
  it('puts changes aside and brings them back, and keeps the entry', async () => {
    expect(await run('git_stash', { action: 'list' })).toBe('The stash is empty.')
    await expect(run('git_stash', { action: 'push' })).rejects.toThrow('no changes')
    await folder.write('a.txt', 'changed\n')
    expect((await detailOf('git_stash', { action: 'push', message: 'wip' }))?.detail).toBe(' M a.txt')
    await run('git_stash', { action: 'push', message: 'wip' })
    expect(await folder.read('a.txt')).toBe('one\ntwo\nthree\n')
    expect(await run('git_stash', { action: 'list' })).toContain('wip')
    expect(await run('git_stash', { action: 'show' })).toContain('+changed')
    await run('git_stash', { action: 'apply' })
    expect(await folder.read('a.txt')).toBe('changed\n')
    expect(await run('git_stash', { action: 'list' })).toContain('wip')
  })

  it('has no way to delete an entry', () => {
    const tool = gitTools(shell).find((one) => one.name === 'git_stash')!
    for (const action of ['drop', 'clear', 'pop']) expect(tool.input.safeParse({ action }).success).toBe(false)
  })
})

it('follows the rules of the project', async () => {
  shell.forbids = (command) => (command.startsWith('git commit') ? 'A rule forbids commits.' : null)
  await expect(run('git_commit', { message: 'x' })).rejects.toThrow('A rule forbids commits.')
})

it('works in a part of a repository', async () => {
  await folder.write('web/b.txt', 'b\n')
  await folder.write('api/c.txt', 'c\n')
  folder.git('add', 'api')
  shell = { folder: await AgentFolder.open(folder.at('web')), git: async () => 'git' }
  await run('git_add', { paths: ['b.txt'] })
  expect(await run('git_diff', { staged: true })).toContain('b.txt')
  // The commit would take along what is staged outside, so that is shown too.
  expect((await detailOf('git_commit', { message: 'x' }))?.detail).toContain('A api/c.txt\nA web/b.txt')
})
