import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { catFiles, lsRemote, lsTree, runGit } from './git.js'
import { createTestRepository } from './testRepository.js'

let remote: Awaited<ReturnType<typeof createTestRepository>>

beforeAll(async () => {
  remote = await createTestRepository()
  await remote.commit({ 'a.txt': 'alpha\n', 'dir/b.txt': 'beta' })
  remote.git('branch', 'feature/x')
})
afterAll(() => remote?.remove())

describe('git', () => {
  it('lists the branches and reads files by id', async () => {
    const options = { allowFile: true }
    const { head, branches } = await lsRemote(remote.url, options)
    expect(head).toBe('main')
    expect([...branches.keys()].sort()).toEqual(['feature/x', 'main'])

    const inRemote = { ...options, cwd: fileURLToPath(remote.url) }
    const entries = await lsTree(branches.get('main')!, inRemote)
    expect(entries.map(({ path, size }) => [path, size])).toEqual([
      ['a.txt', 6],
      ['dir/b.txt', 4],
    ])
    const contents = await catFiles([...entries.map(({ sha }) => sha), 'f'.repeat(40)], inRemote)
    expect([...contents.values()].map(String)).toEqual(['alpha\n', 'beta'])
  })

  it('allows only https unless a test says otherwise', async () => {
    await expect(lsRemote(remote.url, {})).rejects.toMatchObject({ name: 'GitError' })
  })

  it('reports a missing repository without the token', async () => {
    const missing = lsRemote(`${remote.url}-missing`, { allowFile: true, token: 'github_pat_hidden' })
    await expect(missing).rejects.toMatchObject({ kind: 'not_found' })
    await expect(missing).rejects.not.toThrow('github_pat_hidden')
  })

  it('stops when the API shuts down', async () => {
    await expect(runGit(['version'], { signal: AbortSignal.abort() })).rejects.toMatchObject({ kind: 'aborted' })
  })
})
