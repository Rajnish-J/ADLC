import { execFileSync } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { secretValuesIn } from '../runs/evidence.js'
import { WorkFolder } from '../runs/folder.js'
import { GitFiles } from '../runs/git.js'
import { tempFolder } from '../testing/folder.js'
import { envLine, fill, planFill } from './fill.js'

let folder: Awaited<ReturnType<typeof tempFolder>>
let place: { folder: WorkFolder; git: GitFiles }
beforeEach(async () => {
  folder = await tempFolder()
  place = { folder: new WorkFolder(folder.root), git: new GitFiles(folder.root, async () => 'git') }
  git('init', '--quiet')
  await folder.write('.gitignore', '.env\n')
})
afterEach(() => folder.remove())
const git = (...args: string[]) => execFileSync('git', args, { cwd: folder.root })

const plan = (envFiles = ['.env'], missing = ['A', 'B']) => planFill(place, { envFiles }, missing, ['A', 'C'])
const values = (given: Record<string, string>) => ({
  values: Object.entries(given).map(([name, value]) => ({ name, value })),
})

describe('envLine', () => {
  it.each([
    'simple',
    'postgres://ada:secret@localhost:5432/shop?a=b',
    'with space ',
    ' # not a comment',
    'a#b$c',
    "it's",
    'say "hi"',
    `both ' and "`,
    'C:\\new\\table',
    'two\nlines\n',
    '{"a": 1}',
    '-----BEGIN KEY-----\nabc=\n-----END KEY-----',
  ])('keeps %j as it is', (value) => {
    const line = envLine('NAME', value)!
    expect(parseEnv(`FIRST=1\n${line}\nLAST=2\n`)).toEqual({ FIRST: '1', NAME: value, LAST: '2' })
  })

  it('says when no quote is left', () => {
    expect(envLine('NAME', `' " \``)).toBeNull()
  })
})

describe('planFill', () => {
  it('names the missing variables that are stored, and the file', async () => {
    expect(await plan()).toEqual({ file: '.env', exists: false, names: ['A'] })
    expect(await plan(['.env'], ['B'])).toBeNull()
    expect(await plan([])).toBeNull()
  })

  it('refuses a file that could be committed', async () => {
    await expect(plan(['.env.local'])).rejects.toThrow('Git does not ignore .env.local')
    await folder.write('.env', 'X=1\n')
    git('add', '--force', '.env')
    await expect(plan()).rejects.toThrow('Git does not ignore .env')
  })

  it('takes the next file when the first one is in git', async () => {
    await folder.write('.gitignore', '.env.local\n')
    expect(await plan(['.env', '.env.local'])).toMatchObject({ file: '.env.local' })
  })

  it('refuses a folder without git, and a file whose values would not be redacted', async () => {
    await folder.write('.gitignore', '*.txt\n.env\n')
    await expect(plan(['secrets.txt'])).rejects.toThrow('not a .env file')
    await expect(plan(['dist/.env'])).rejects.toThrow('not a .env file')
    const bare = await tempFolder()
    try {
      const elsewhere = { folder: new WorkFolder(bare.root), git: new GitFiles(bare.root, async () => 'git') }
      await expect(planFill(elsewhere, { envFiles: ['.env'] }, ['A'], ['A'])).rejects.toThrow('Git does not ignore')
    } finally {
      await bare.remove()
    }
  })
})

describe('fill', () => {
  it('makes the file for this person only, and its values are known to the redaction', async () => {
    const value = 'blue-horse\nbattery'
    expect(await fill(place, (await plan())!, values({ A: value }))).toEqual({ written: ['A'] })
    expect(await folder.read('.env')).toBe(`A='${value}'\n`)
    if (process.platform !== 'win32') expect((await stat(folder.at('.env'))).mode & 0o777).toBe(0o600)
    expect(await secretValuesIn(folder.root)).toContain(value)
  })

  it('adds at the end and changes nothing that is there', async () => {
    const text = '# mine\r\nA=\r\nX="1" # one'
    await folder.write('.env', text)
    await fill(place, (await plan())!, values({ A: 'new', C: 'not asked for' }))
    expect(await folder.read('.env')).toBe(`${text}\r\nA=new\r\n`)
  })

  it('leaves a value alone that came while the question was open', async () => {
    const found = (await plan())!
    await folder.write('.env', 'A=mine\n')
    expect(await fill(place, found, values({ A: 'theirs' }))).toEqual({ written: [] })
    expect(await folder.read('.env')).toBe('A=mine\n')
  })

  it('looks again whether git ignores the file', async () => {
    const found = (await plan())!
    await folder.write('.gitignore', '')
    await expect(fill(place, found, values({ A: 'new' }))).rejects.toThrow('Git does not ignore')
    expect(folder.exists('.env')).toBe(false)
  })

  it('writes nothing into a file with an open quote', async () => {
    await folder.write('.env', `X='1\n`)
    await expect(fill(place, (await plan())!, values({ A: `it"s 'x'` }))).rejects.toThrow()
    expect(await folder.read('.env')).toBe(`X='1\n`)
  })
})
