import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { copyFile, readFile, symlink } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { TestSettingsSchema, type TestCommand } from '@adlc/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkFolder } from '../runs/folder.js'
import { GitFiles } from '../runs/git.js'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { LogFiles } from './logs.js'
import { runTests, type TestRunOptions } from './testRun.js'

const samples = fileURLToPath(new URL('../../../../tests/reports/', import.meta.url))
const NODE = JSON.stringify(process.execPath)

// Each test starts Git and Node many times, which is slow on Windows.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

let folder: TempFolder
beforeEach(async () => {
  folder = await tempFolder()
  folder.git('init', '-q')
  folder.git('config', 'user.email', 'ada@example.com')
  folder.git('config', 'user.name', 'Ada')
  await copyFile(`${samples}playwright-trace.zip`, folder.at('trace.zip'))
  for (const name of ['vitest.json', 'playwright.json', 'pytest.xml', 'jest.json']) {
    // As if the runner had worked in this folder.
    const text = (await readFile(samples + name, 'utf8')).replaceAll('/project', folder.root.replaceAll('\\', '/'))
    await folder.write(name, text)
  }
  // Stands in for a test runner: it writes a sample where it is told to.
  await folder.write(
    'runner.mjs',
    `import { appendFileSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
     const [sample, code, ...args] = process.argv.slice(2)
     const value = (flag) => args.find((arg) => arg.startsWith(flag))?.slice(flag.length)
     const file = value('--outputFile.json=') ?? value('--outputFile=') ?? value('--junitxml=') ?? process.env.PLAYWRIGHT_JSON_OUTPUT_FILE
     console.log('args: ' + args.join(' '))
     appendFileSync('server.log', 'GET /cart 500\\n')
     let text = sample === 'none' ? '' : readFileSync(sample, 'utf8')
     const results = value('--output=')
     if (results) {
       mkdirSync(results + '/shop-pays-for-the-cart-retry1', { recursive: true })
       copyFileSync('trace.zip', results + '/shop-pays-for-the-cart-retry1/trace.zip')
       text = text.replaceAll(process.cwd().replaceAll('\\\\', '/') + '/test-results', results.replaceAll('\\\\', '/'))
     }
     if (text) writeFileSync(file, text)
     process.exit(Number(code))`,
  )
  await folder.write('server.log', 'old line\n')
  folder.git('add', '.')
  folder.git('commit', '-qm', 'start')
})
afterEach(() => folder.remove())

type More = Partial<Omit<TestRunOptions, 'command' | 'settings'>> & { settings?: object }
function run(command: Partial<TestCommand>, { settings = {}, ...more }: More = {}) {
  const work = new WorkFolder(folder.root)
  return runTests(
    { folder: work, git: new GitFiles(folder.root, async () => 'git') },
    {
      settings: TestSettingsSchema.parse(settings),
      command: { name: 'Unit tests', runner: 'vitest', command: `${NODE} runner.mjs vitest.json 1`, ...command },
      signal: new AbortController().signal,
      ...more,
    },
  )
}

describe('a run of the tests', () => {
  it('has the results, the output and only the new lines of the log', async () => {
    const outcome = await run({}, { settings: { logFiles: ['server.log'] } })
    expect(outcome).toMatchObject({
      counts: { passed: 2, failed: 2, skipped: 1, broken: 1 },
      passed: false,
      exitCode: 1,
      problem: null,
      output: expect.stringContaining('args: --reporter=default --reporter=json'),
      logs: [{ path: 'server.log', text: 'GET /cart 500\n' }],
      isHealthy: null,
      isPartial: false,
      notes: [],
    })
    expect(outcome.tests[0]!.file).toBe('vitest/broken.test.js')
  })

  it('sends what the browser said, for Playwright', async () => {
    const { browser, counts } = await run({ runner: 'playwright', command: `${NODE} runner.mjs playwright.json 1` })
    expect(counts.failed).toBe(1)
    expect(browser.map(({ type }) => type)).toEqual(['request', 'console', 'console'])
  })

  it('reads no trace outside its own folder, whatever the report names', async () => {
    const text = (await folder.read('playwright.json')).replace(
      /"[^"]*retry1\/trace\.zip"/,
      JSON.stringify(folder.at('trace.zip')),
    )
    await folder.write('playwright.json', text)
    const { browser } = await run({ runner: 'playwright', command: `${NODE} runner.mjs playwright.json 1` })
    expect(browser).toEqual([])
  })

  it('runs only some files, from the folder of the command', async () => {
    await folder.write('api/a [x].test.js', '')
    const { output } = await run(
      { command: `${NODE} ../runner.mjs ../vitest.json 0`, folder: './api' },
      { files: ['api/a [x].test.js'] },
    )
    expect(output).toContain('--includeTaskLocation a [x].test.js')
    for (const file of ['../a.js', '/etc/passwd', 'none.js', '$(id).js', '-x', '']) {
      await expect(run({}, { files: [file] })).rejects.toThrow('is not a test file')
    }
  })
})

it('gives the files from the folder of the project when the runner counts from another one', async () => {
  await folder.write('api/test_cart.py', '')
  const { tests } = await run({ runner: 'pytest', command: `${NODE} ../runner.mjs ../pytest.xml 1`, folder: 'api' })
  const failed = tests.find(({ name }) => name?.endsWith('empty_cart_as_zero'))!
  expect(failed.file).toBe('api/test_cart.py')
  expect(failed.stack).toContain('\napi/test_cart.py:15: AssertionError')
  // It is not there, so nothing is made up.
  expect(tests[0]!.file).toBe('test_broken.py')
})

describe('no file that git tracks', () => {
  it('is changed, and nothing is left behind', async () => {
    await folder.write('server.log', 'old line\n')
    const before = folder.git('count-objects', '-v')
    const { commitSha, treeHash } = await run({ command: `${NODE} -e 0` })
    expect(folder.git('status', '--porcelain')).toBe('')
    expect(folder.git('count-objects', '-v')).toBe(before)
    expect(folder.exists('.adlc/tests')).toBe(false)
    expect(commitSha).toBe(folder.git('rev-parse', 'HEAD').trim())
    // Nothing is changed, so it is the tree of the commit.
    expect(treeHash).toBe(folder.git('rev-parse', 'HEAD^{tree}').trim())
  })

  it('has the same state when the step is handed in, until something changes', async () => {
    const { treeHash } = await run({ command: `${NODE} -e 0` })
    const git = new GitFiles(folder.root, async () => 'git')
    const now = async () => (await git.stateIn(new WorkFolder(folder.root))).treeHash
    expect(await now()).toBe(treeHash)
    await folder.write('.adlc/notes.md', 'ignored')
    expect(await now()).toBe(treeHash)
    await folder.write('new.ts', 'export {}\n')
    expect(await now()).not.toBe(treeHash)
    expect(folder.git('status', '--porcelain')).toBe('?? new.ts\n')
  })

  it('has to be committed to count as another state of the code', async () => {
    const hash = async () => (await run({ command: `${NODE} -e 0` })).treeHash
    const clean = await hash()
    await folder.write('new.js', '1')
    const changed = await hash()
    expect(changed).toMatch(/^[0-9a-f]{40}$/)
    expect(changed).not.toBe(clean)
    expect(await hash()).toBe(changed)
    expect(folder.git('status', '--porcelain')).toBe('?? new.js\n')
  })
})

describe('without a usable report', () => {
  it.each([
    ['none 2', 'The command wrote no report. The command ended with exit code 2.'],
    ['none 0', 'The command wrote no report. The command ended with exit code 0.'],
    ['runner.mjs 1', 'The report cannot be read: it is not complete JSON. The command ended with exit code 1.'],
    ['empty.json 0', 'The report holds no tests. The command ended with exit code 0.'],
    ['good.json 1', 'No test failed, but something else did. The command ended with exit code 1.'],
  ])('%s is a problem and no success', async (args, problem) => {
    await folder.write('empty.json', '{"testResults":[]}')
    const good = { title: 'a', status: 'passed' }
    await folder.write(
      'good.json',
      JSON.stringify({ testResults: [{ name: 'a.js', status: 'passed', assertionResults: [good] }] }),
    )
    const outcome = await run({ command: `${NODE} runner.mjs ${args}` })
    expect(outcome).toMatchObject({ problem, passed: false })
    expect((await run({ command: `${NODE} runner.mjs good.json 0` })).passed).toBe(true)
  })

  it('does not take the report of the run before', async () => {
    const command = { runner: 'junit', report: 'pytest.xml', command: `${NODE} -e 0` } as const
    const old = await run(command)
    expect(old).toMatchObject({ passed: false, problem: expect.stringContaining('no new report') })
    // It belongs to the project, so it is still there.
    expect(folder.exists('pytest.xml')).toBe(true)
    const again = `${NODE} -e "const f=require('fs');f.writeFileSync('pytest.xml',f.readFileSync('pytest.xml')+' ')"`
    expect((await run({ ...command, command: again })).tests.length).toBeGreaterThan(5)
  })

  it('says that the command does not exist', async () => {
    await expect(run({ command: 'adlc-no-such-program test' })).rejects.toThrow('adlc-no-such-program was not found')
    await expect(run({ folder: 'nowhere' })).rejects.toThrow('The folder nowhere of the settings does not exist')
  })

  it('says that it was stopped or took too long', async () => {
    await folder.write('wait.mjs', 'setTimeout(() => {}, 60000)')
    const command = `${NODE} wait.mjs`
    const late = await run({ command }, { times: { testsMs: 100 } })
    expect(late).toMatchObject({
      exitCode: null,
      problem: expect.stringContaining('did not end within'),
      passed: false,
    })
    const { problem } = await run({ command }, { signal: AbortSignal.timeout(100) })
    expect(problem).toBe('The tests were stopped.')
  })
})

describe('the server of the project', () => {
  async function freePort() {
    const server = createServer()
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const { port } = server.address() as AddressInfo
    await new Promise((done) => server.close(done))
    return port
  }
  const answers = (url: string) =>
    fetch(url).then(
      () => true,
      () => false,
    )

  it('is started for the tests, gives its log, and is stopped', async () => {
    const healthUrl = `http://127.0.0.1:${await freePort()}/health`
    await folder.write(
      'server.mjs',
      `import { createServer } from 'node:http'
       console.log('starting')
       createServer((_, response) => response.end()).listen(${new URL(healthUrl).port}, '127.0.0.1')`,
    )
    const settings = { healthUrl, server: { command: `${NODE} server.mjs` } }
    const outcome = await run({}, { settings })
    expect(outcome).toMatchObject({ isHealthy: true, notes: [] })
    expect(outcome.logs).toEqual([{ path: null, text: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z starting\n$/) }])
    expect(await answers(healthUrl)).toBe(false)
  })

  it('is left alone when it answers already', async () => {
    const server = createServer((_, response) => response.end())
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const healthUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
    const { logs, isHealthy } = await run({}, { settings: { healthUrl, server: { command: 'adlc-no-such-program' } } })
    expect([logs, isHealthy]).toEqual([[], true])
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
  })

  it('that does not start leaves a note, and the tests run', async () => {
    const settings = { healthUrl: `http://127.0.0.1:${await freePort()}/`, server: { command: 'adlc-no-such-program' } }
    const { notes, counts, isHealthy } = await run({}, { settings })
    expect(notes).toEqual([expect.stringContaining('did not answer')])
    expect([counts.failed, isHealthy]).toEqual([2, false])
  })
})

describe('log files', () => {
  const watch = (...paths: string[]) => LogFiles.watch(new WorkFolder(folder.root), paths)

  it('that are new, or were started again, are read from their start', async () => {
    const logs = await watch('new.log', 'server.log', 'none.log')
    await folder.write('new.log', 'first\n')
    await folder.write('server.log', 'a\n')
    expect(await logs.added()).toEqual([
      { path: 'new.log', text: 'first\n' },
      { path: 'server.log', text: 'a\n' },
    ])
  })

  it('that grew a lot give their end, in whole lines', async () => {
    const logs = await watch('server.log')
    await folder.write('server.log', 'old line\n' + 'x'.repeat(99).concat('\n').repeat(5_000) + 'last\n')
    const [log] = await logs.added()
    expect(log!.text).toMatch(/^\[older lines left out\]\nx{99}\n/)
    expect(log!.text.endsWith('last\n')).toBe(true)
    expect(log!.text.length).toBeLessThan(200_100)
  })

  it.skipIf(process.platform === 'win32')('behind a link are not read', async () => {
    await symlink('/etc/hostname', folder.at('link.log'))
    expect(await (await watch('link.log')).added()).toEqual([])
  })
})
