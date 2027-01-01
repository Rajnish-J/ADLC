import { afterEach, beforeEach, expect, it } from 'vitest'
import type { RunGit } from '../newProject/git.js'
import { gitRunner } from '../newProject/git.js'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { clone, gitHubName, isCloneOf } from './repository.js'

let folder: TempFolder
beforeEach(async () => void (folder = await tempFolder()))
afterEach(() => folder.remove())
const SHOP = { owner: 'Acme', name: 'Shop.web' }

it.each([
  'https://github.com/acme/shop.web',
  'https://github.com/Acme/Shop.web.git',
  'https://github.com/acme/shop.web/',
  'https://ada:secret@github.com/acme/shop.web.git',
  'https://www.github.com/acme/shop.web',
  'git@github.com:acme/shop.web.git',
  'github.com:acme/shop.web',
  'ssh://git@github.com/acme/shop.web.git',
  'ssh://git@ssh.github.com:443/acme/shop.web.git',
])('knows the repository in %s', (remote) => {
  expect(gitHubName(remote)).toBe('acme/shop.web')
})

it.each([
  'https://github.com.evil.example/acme/shop.web',
  'https://evil.example/github.com/acme/shop.web',
  'https://evil.example/?x=@github.com/acme/shop.web',
  'https://notgithub.com/acme/shop.web',
  'git@evil.example:github.com/acme/shop.web',
  'https://github.com/acme/shop.web/more',
  'https://github.com/acme',
  '../acme/shop.web',
  '',
])('does not take %s for one at GitHub', (remote) => {
  expect(gitHubName(remote)).toBeNull()
})

it('looks at every remote of a folder', async () => {
  const run = gitRunner('git')
  expect(await isCloneOf(run, folder.root, SHOP)).toBe(false)
  folder.git('init', '--quiet')
  expect(await isCloneOf(run, folder.root, SHOP)).toBe(false)
  folder.git('remote', 'add', 'origin', 'https://github.com/ada/shop.web.git')
  expect(await isCloneOf(run, folder.root, SHOP)).toBe(false)
  folder.git('remote', 'add', 'upstream', 'git@github.com:acme/shop.web.git')
  expect(await isCloneOf(run, folder.root, SHOP)).toBe(true)
})

it('clones into a new folder, and writes over nothing', async () => {
  const calls: string[][] = []
  const run: RunGit = async (_folder, args) => {
    calls.push(args)
    return { ok: true, output: '', reason: '' }
  }
  expect(await clone(run, folder.root, SHOP)).toEqual({ folder: folder.at('Shop.web') })
  const address = 'https://github.com/Acme/Shop.web.git'
  expect(calls).toEqual([['clone', '--quiet', '--', address, folder.at('Shop.web')]])
  await folder.write('Shop.web/mine.txt', 'mine')
  expect(await clone(run, folder.root, SHOP)).toEqual({
    problem: expect.stringContaining('is there already') as string,
  })
  for (const name of ['..', '../other', '-x y']) {
    expect(await clone(run, folder.root, { owner: 'acme', name })).toHaveProperty('problem')
  }
  expect(calls).toHaveLength(1)
})
