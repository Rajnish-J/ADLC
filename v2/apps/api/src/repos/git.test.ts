import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { catFiles, lsRemote, lsTree, runGit } from './git.js'
import { createTestRepository } from './testRepository.js'

let remote: Awaited<ReturnType<typeof createTestRepository>>

beforeAll(async () => {
  remote = await createTestRepository()
  await remote.commit({ 'a.txt': 'alpha\n', 'dir/b.txt': 'beta' })
  remote.git('branch', 'feature/x')
})
afterAll(() => remote?.remove())
afterEach(() => vi.unstubAllEnvs())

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

  it('does not hand the secrets of the platform to git', async () => {
    const example = readFileSync(new URL('../../../../.env.example', import.meta.url), 'utf8')
    const names = [...example.matchAll(/^([A-Z_]+)=/gm)].map(([, name]) => name!)
    const secrets = names.filter((name) => /SECRET|TOKEN|KEY|PASSWORD|DATABASE_URL/.test(name))
    expect(secrets).toContain('REPO_CREDENTIAL_KEY')
    for (const name of secrets) vi.stubEnv(name, 'hidden-value')
    vi.stubEnv('HTTPS_PROXY', 'http://proxy.example.com')

    // An alias that starts with ! is a program that git starts, which sees what git sees.
    const seen = String(await runGit(['-c', 'alias.show-env=!env', 'show-env'])).split(/\r?\n/)

    // Names only: a failing test must not print the environment.
    expect(seen.filter((line) => line.endsWith('=hidden-value')).map((line) => line.split('=')[0])).toEqual([])
    expect(seen.includes('HTTPS_PROXY=http://proxy.example.com')).toBe(true)
  })

  it('stops when the API shuts down', async () => {
    await expect(runGit(['version'], { signal: AbortSignal.abort() })).rejects.toMatchObject({ kind: 'aborted' })
  })
})
