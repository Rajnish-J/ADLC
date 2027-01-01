import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { symlink } from 'node:fs/promises'
import { tempFolder, type TempFolder } from '../../testing/folder.js'
import { AgentFolder } from '../paths.js'
import { searchText } from '../search.js'
import { searchTools } from './search.js'

let folder: TempFolder
let hasGit: boolean
beforeEach(async () => {
  folder = await tempFolder()
  hasGit = true
})
afterEach(() => folder.remove())

const signal = new AbortController().signal
async function run(name: string, input: object, stop = signal) {
  const finder = { folder: await AgentFolder.open(folder.root), git: async () => (hasGit ? 'git' : null) }
  const tool = searchTools(finder).find((one) => one.name === name)!
  expect(tool.changes).toBe(false)
  const call = await tool.prepare(tool.input.parse(input), stop)
  expect(call.question).toBeUndefined()
  return call.run(stop)
}
const search = (input: object) => run('search_files', input)
const glob = (input: object) => run('glob_files', input)

describe.each(['with git', 'without git'])('what is left out, %s', (how) => {
  beforeEach(async () => {
    hasGit = how === 'with git'
    if (hasGit) folder.git('init', '--quiet')
    await folder.write('.gitignore', 'dist/\n*.log\n!keep.log\n')
    await folder.write('src/.gitignore', '/local.ts\n')
    await Promise.all(
      [
        ...['src/a.ts', 'src/local.ts', 'src/deep/local.ts', 'dist/a.js', 'x.log', 'keep.log'],
        ...['.env', 'certs/server.key', 'sp ace/\u00fc.ts'],
      ].map((path) => folder.write(path, 'wanted\n')),
    )
  })

  it('is what .gitignore says, and files with secrets', async () => {
    const found = (await glob({ pattern: '**' })).split('\n')
    expect(found).toEqual([
      '.gitignore',
      'keep.log',
      'sp ace/\u00fc.ts',
      'src/.gitignore',
      'src/a.ts',
      'src/deep/local.ts',
    ])
    const lines = (await search({ pattern: 'wanted' })).split('\n')
    expect(lines).toEqual([
      'keep.log:1: wanted',
      'sp ace/\u00fc.ts:1: wanted',
      'src/a.ts:1: wanted',
      'src/deep/local.ts:1: wanted',
    ])
  })

  it('is everything behind a link', async () => {
    const outside = await tempFolder()
    await outside.write('a.ts', 'wanted')
    await symlink(outside.root, folder.at('out'), 'junction')
    try {
      expect(await search({ pattern: 'wanted' })).not.toContain('out/')
    } finally {
      await outside.remove()
    }
  })
})

describe('a search', () => {
  it('takes a pattern or plain text, and names the line', async () => {
    await folder.write('a.ts', 'const a = 1\r\nfoo(a)\r\nFOO\r\n')
    expect(await search({ pattern: 'fo+\\(' })).toBe('a.ts:2: foo(a)')
    expect(await search({ pattern: 'foo(', plain: true })).toBe('a.ts:2: foo(a)')
    expect(await search({ pattern: 'foo$', ignore_case: true })).toBe('a.ts:3: FOO')
    expect(await search({ pattern: 'bar' })).toBe('Nothing was found.')
    await expect(search({ pattern: 'foo(' })).rejects.toThrow('no valid regular expression')
  })

  it('looks only where it was told to', async () => {
    for (const path of ['src/a.ts', 'src/a.py', 'srcs/a.ts', 'b.ts']) await folder.write(path, 'wanted')
    expect(await search({ pattern: 'wanted', path: 'src' })).toBe('src/a.py:1: wanted\nsrc/a.ts:1: wanted')
    expect(await search({ pattern: 'wanted', path: 'src/a.py' })).toBe('src/a.py:1: wanted')
    expect(await search({ pattern: 'wanted', files: '*.py' })).toBe('src/a.py:1: wanted')
    expect(await search({ pattern: 'wanted', files: 'src/*.ts' })).toBe('src/a.ts:1: wanted')
    await expect(search({ pattern: 'wanted', path: '../other' })).rejects.toThrow('is refused')
    await expect(search({ pattern: 'wanted', path: 'gone' })).rejects.toThrow('There is no file or folder gone')
  })

  it('names its limits', async () => {
    await folder.write('a.txt', 'wanted\n'.repeat(20))
    await folder.write('big.txt', 'wanted'.padEnd(1_000_001))
    await folder.write('wide.txt', `${'-'.repeat(1_000)}wanted${'-'.repeat(1_000)}`)
    const text = await search({ pattern: 'wanted', limit: 5 })
    expect(text).toContain('a.txt:5')
    expect(text).not.toContain('a.txt:6')
    expect(text).toContain('Only the first 5 are shown.')
    const all = await search({ pattern: 'wanted' })
    expect(all).toContain('1 files over 1000000 bytes were left out.')
    expect(all).toMatch(/wide\.txt:1: -+wanted-+ \.\.\.$/m)
    expect(all.split('\n').every((line) => line.length < 400)).toBe(true)
  })

  const slow = (stop: AbortSignal, timeoutMs: number) =>
    searchText(
      { root: folder.root, paths: ['a.txt'], pattern: '(a+)+$', flags: '', maxHits: 1, maxBytes: 1_000 },
      stop,
      timeoutMs,
    )

  it('ends when its pattern takes forever, or the person stops it', async () => {
    await folder.write('a.txt', `${'a'.repeat(40)}!`)
    await expect(slow(signal, 300)).rejects.toThrow('took more than 0.3 seconds')
    const stop = new AbortController()
    setTimeout(() => stop.abort(), 100)
    await expect(slow(stop.signal, 20_000)).rejects.toThrow('aborted')
  })
})

describe('finding files', () => {
  it('matches the path from the folder that was named', async () => {
    for (const path of ['src/a.test.ts', 'src/deep/b.test.ts', 'c.test.ts', '.github/ci.yml'])
      await folder.write(path, '')
    expect(await glob({ pattern: '**/*.test.ts' })).toBe('c.test.ts\nsrc/a.test.ts\nsrc/deep/b.test.ts')
    expect(await glob({ pattern: '*.ts', path: 'src' })).toBe('src/a.test.ts')
    expect(await glob({ pattern: '**/*.yml' })).toBe('.github/ci.yml')
    expect(await glob({ pattern: '**/*.ts', limit: 1 })).toContain('2 more are not shown. The limit is 1.')
    expect(await glob({ pattern: '*.go' })).toBe('Nothing was found.')
    await expect(glob({ pattern: '../*' })).rejects.toThrow('must not hold ..')
  })
})
