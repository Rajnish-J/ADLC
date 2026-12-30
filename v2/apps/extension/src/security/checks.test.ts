import { createHash } from 'node:crypto'
import { RunChecksSchema } from '@adlc/contracts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChangeTracker } from '../runs/changes.js'
import { WorkFolder } from '../runs/folder.js'
import { GitFiles } from '../runs/git.js'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { uuid } from '../testing/runs.js'
import { checksOf } from './checks.js'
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
beforeEach(async () => {
  folder = await tempFolder()
  folder.git('init', '--quiet', '-b', 'main')
  await folder.write('.gitignore', '.env\n')
  await folder.write('.gitattributes', '*.lock -diff\n')
  await folder.write('old.ts', `const old = '${token('old')}'\n`)
  tracker = new ChangeTracker(new GitFiles(folder.root, async () => 'git'), new WorkFolder(folder.root), uuid(1))
  await tracker.start()
})
afterEach(() => folder.remove())

const look = async () => RunChecksSchema.parse(await checksOf((await tracker.facts())!, PROJECT, undefined))
const secrets = async () => (await look()).scans.find(({ scan }) => scan === 'secrets')!

it('finds a secret in the lines that a run added, and says where and not what', async () => {
  await folder.write('old.ts', `const old = '${token('old')}'\n\nconst a = 1\nconst b = '${token('b')}'\n`)
  await folder.write('part/new.ts', `x\n// ${token('b')}\n`)
  const checks = await look()
  const [scan] = checks.scans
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
  expect(JSON.stringify(checks)).not.toContain(token('b').slice(4))
  expect(checks.files.map(({ path }) => path)).toEqual(['old.ts', 'part/new.ts'])
  expect([checks.fileCount, checks.actions, checks.commandsSeen]).toEqual([2, [], false])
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
    isBinary: false,
  }))
  const checks = RunChecksSchema.parse(await checksOf({ ...facts, files }, PROJECT, undefined))
  expect([checks.files.length, checks.fileCount]).toEqual([5_000, 5_001])
})
