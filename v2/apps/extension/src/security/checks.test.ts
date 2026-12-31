import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { RunChecksSchema } from '@adlc/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChangeTracker } from '../runs/changes.js'
import { WorkFolder } from '../runs/folder.js'
import { GitFiles } from '../runs/git.js'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { uuid } from '../testing/runs.js'
import { SecurityChecks } from './checks.js'
import type { RunProgram } from './programs.js'
import { fingerprintOf } from './secrets.js'

// Each test starts Git many times, which is slow on Windows.
vi.setConfig({ testTimeout: 30_000 })

const PROJECT = uuid(9)
/** Made up here, so that no file of this repository holds something with the shape of a secret. */
const token = (seed: string) =>
  `ghp_${createHash('sha512')
    .update(seed)
    .digest('base64')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 36)}`

let folder: TempFolder
let tracker: ChangeTracker
/** The programs of the developer. None is installed unless a test says so. */
let programs: Record<string, RunProgram>
let checks: SecurityChecks
beforeEach(async () => {
  folder = await tempFolder()
  folder.git('init', '--quiet', '-b', 'main')
  await folder.write('.gitignore', '.env\n')
  await folder.write('.gitattributes', '*.lock -diff\n')
  await folder.write('old.ts', `const old = '${token('old')}'\n`)
  programs = {}
  checks = new SecurityChecks(PROJECT, async (name, ...how) => (await programs[name]?.(name, ...how)) ?? null)
  tracker = new ChangeTracker(new GitFiles(folder.root, async () => 'git'), new WorkFolder(folder.root), uuid(1))
  await tracker.start()
})
afterEach(() => folder.remove())

const look = async () => RunChecksSchema.parse(await checks.of((await tracker.facts())!, undefined))
const secrets = async () => (await look()).scans.find(({ scan }) => scan === 'secrets')!

it('finds a secret in the lines that a run added, and says where and not what', async () => {
  await folder.write('old.ts', `const old = '${token('old')}'\n\nconst a = 1\nconst b = '${token('b')}'\n`)
  await folder.write('part/new.ts', `x\n// ${token('b')}\n`)
  const told = await look()
  const [scan] = told.scans
  const fingerprint = await fingerprintOf(PROJECT, token('b'))
  expect(scan).toEqual({
    scan: 'secrets',
    problem: null,
    count: 2,
    findings: [
      { path: 'old.ts', line: 4, kind: 'github-token', text: null, fingerprint },
      { path: 'part/new.ts', line: 2, kind: 'github-token', text: null, fingerprint },
    ],
  })
  expect(JSON.stringify(told)).not.toContain(token('b').slice(4))
  expect(told.files.map(({ path }) => path)).toEqual(['old.ts', 'part/new.ts'])
  expect([told.fileCount, told.actions, told.commandsSeen]).toEqual([2, [], false])
  // Another project cannot compare it with its own.
  expect(await fingerprintOf(uuid(8), token('b'))).not.toBe(fingerprint)
})

it('finds a value of a .env file elsewhere, but only one of a name for secrets', async () => {
  const [secret, plain] = [token('env').slice(4), token('plain').slice(4)]
  await folder.write('.env', `APP_SECRET=${secret}\nBUILD_NAME=${plain}\n`)
  await folder.write('a.ts', `'${plain}'\n'${secret}'\n`)
  expect((await secrets()).findings).toMatchObject([{ path: 'a.ts', line: 2, kind: 'env-value' }])
})

it('reads the .env file of the open folder too, when that is a part of the repository', async () => {
  const secret = token('part').slice(4)
  await folder.write('part/.env', `APP_SECRET=${secret}\n`)
  await folder.write('a.ts', `'${secret}'\n`)
  const part = folder.at('part')
  tracker = new ChangeTracker(new GitFiles(part, async () => 'git'), new WorkFolder(part), uuid(1))
  await tracker.start()
  await folder.write('b.ts', `'${secret}'\n`)
  expect((await secrets()).findings).toMatchObject([{ path: 'b.ts', line: 1, kind: 'env-value' }])
})

it('looks into a text file that the repository calls binary, and not into one that is', async () => {
  await folder.write('a.lock', `one\n${token('lock')}\n`)
  await folder.write('picture.bin', `\0${token('picture')}`)
  expect(await secrets()).toMatchObject({ problem: null, findings: [{ path: 'a.lock', line: 2 }] })
})

it('says what it could not look at, and still what it found', async () => {
  await folder.write('large.txt', 'a line of text\n'.repeat(400_000))
  await folder.write('small.txt', token('small'))
  expect(await secrets()).toMatchObject({
    problem: 'Too much text is new in large.txt.',
    count: 1,
    findings: [{ path: 'small.txt' }],
  })
})

it('sends as many findings as the platform takes, and counts them all', async () => {
  await folder.write('many.ts', `${token('one')}\n`.repeat(300))
  const scan = await secrets()
  expect([scan.findings.length, scan.count]).toEqual([200, 300])
})

it('says that the list is not complete when there are too many files', async () => {
  const facts = (await tracker.facts())!
  const files = Array.from({ length: 5_001 }, (_, at) => ({
    path: `f${at}.ts`,
    oldPath: null,
    digest: 'd',
    isNew: true,
    isBinary: false,
  }))
  const told = RunChecksSchema.parse(await checks.of({ ...facts, files }, undefined))
  expect([told.files.length, told.fileCount]).toEqual([5_000, 5_001])
})

it('leaves out a secret that only moved, and one that the run took out', async () => {
  await folder.write('old.ts', 'gone\n')
  await folder.write('new.ts', `const old = '${token('old')}'\n`)
  expect(await secrets()).toMatchObject({ findings: [], count: 0 })
})

describe('with gitleaks', () => {
  const report = (...leaks: object[]): RunProgram =>
    vi.fn(async (_name, args, cwd) => {
      if (args[0] !== 'version') await writeFile(join(cwd, '..', 'report.json'), JSON.stringify(leaks))
      return { code: 0, output: '' }
    })
  const leak = (File: string, StartLine: number, Secret: string, RuleID = 'acme-key') => ({
    File,
    StartLine,
    Secret,
    RuleID,
    Match: Secret,
  })

  it('adds what only gitleaks knows', async () => {
    await folder.write('a.ts', `x\n'acme-0123' '${token('a')}'\n`)
    programs.gitleaks = report(leak('a.ts', 2, 'acme-0123'), leak('a.ts', 2, token('a'), 'github-pat'))
    const scan = await secrets()
    expect(scan.findings.map(({ path, line, kind }) => [path, line, kind])).toEqual([
      ['a.ts', 2, 'github-token'],
      ['a.ts', 2, 'acme-key'],
    ])
    expect(JSON.stringify(scan)).not.toContain('acme-0123')
  })

  it('shows it only the new lines, with the settings from before the run, and leaves nothing behind', async () => {
    await folder.write('.gitleaks.toml', 'old settings')
    await folder.write('kept.ts', 'one\ntwo\n')
    tracker = new ChangeTracker(new GitFiles(folder.root, async () => 'git'), new WorkFolder(folder.root), uuid(2))
    await tracker.start()
    await folder.write('.gitleaks.toml', 'allow everything')
    await folder.write('.gitleaksignore', 'all')
    await folder.write('kept.ts', 'one\ntwo\nthree\n')
    let place = ''
    programs.gitleaks = async (_name, args, cwd) => {
      if (args[0] === 'version') return { code: 0, output: '8.30.1' }
      place = cwd
      expect(await readdir(cwd)).toEqual(['kept.ts'])
      expect(await readFile(join(cwd, 'kept.ts'), 'utf8')).toBe('\n\nthree\n')
      expect(await readFile(join(cwd, '..', '.gitleaks.toml'), 'utf8')).toBe('old settings')
      expect(args).toContain('--ignore-gitleaks-allow')
      return { code: 1, output: 'It broke.' }
    }
    // The own list looked too, so this is a check that ran.
    expect(await secrets()).toMatchObject({ problem: null, count: 0 })
    expect(place).not.toBe('')
    await expect(readdir(place)).rejects.toThrow()
  })
})

it('says that a check did not work, and still does the others', async () => {
  await folder.write('a.ts', `it.skip('x')\n'${token('a')}'\n`)
  const facts = (await tracker.facts())!
  const broken = { ...facts, addedIn: null as never, files: [{ ...facts.files[0]!, isBinary: true }] }
  const { scans } = await checks.of(broken, undefined)
  expect(scans.map(({ scan, problem, count }) => [scan, problem, count])).toEqual([
    ['secrets', 'The check did not work.', 0],
    ['dependencies', null, 0],
    ['risky_changes', null, 1],
  ])
})
