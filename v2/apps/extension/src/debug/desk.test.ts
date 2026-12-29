import { readFileSync } from 'node:fs'
import type { EvidenceItem } from '@adlc/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRun } from '../testing/runs.js'
import { openWindow } from '../testing/session.js'
import * as vscode from '../testing/vscode.js'
import { summaryOf } from './summary.js'

const NODE = JSON.stringify(process.execPath)
const REPORT = readFileSync(new URL('../../../../tests/reports/vitest.json', import.meta.url), 'utf8')
const COMMAND = { name: 'Unit tests', runner: 'vitest', command: `${NODE} runner.mjs` }

// Each test starts Git and Node, which is slow on Windows.
vi.setConfig({ testTimeout: 30_000 })

let here: Awaited<ReturnType<typeof openWindow>>
beforeEach(async () => {
  here = await openWindow()
  await here.folder.write('.env', 'SHOP_KEY=blue-horse-battery\n')
  await here.folder.write('report.json', REPORT.replaceAll('/project', here.folder.root.replaceAll('\\', '/')))
  await here.folder.write(
    'runner.mjs',
    `import { copyFileSync, writeFileSync } from 'node:fs'
     writeFileSync('ran', '')
     console.log('connected with blue-horse-battery')
     copyFileSync('report.json', process.argv.find((arg) => arg.startsWith('--outputFile.json=')).slice(18))
     process.exitCode = 1`,
  )
})
afterEach(() => here.close())

const settings = (testing: object, more: object = {}) =>
  void (here.platform.projects[0]!.project.settings = { testing, ...more })
const runTests = () => vscode.commands.executeCommand('adlc.runTests')
const hasRun = () => here.folder.exists('ran')
const questions = () => here.shown.filter(([message]) => message.startsWith('Run the tests'))
const sent = (): EvidenceItem[] => here.platform.evidence.flatMap(({ items }) => items)

async function openRun() {
  const run = new FakeRun([{ harness: 'claude-code' }])
  here.platform.runs.unshift(run)
  here.reply('Start ', 'Start')
  here.start()
  await vi.waitFor(() => expect(here.opened).toHaveLength(1))
  return run
}

describe('a test command', () => {
  it('never starts without a yes, and asks again only when it changed', async () => {
    settings({ commands: [COMMAND] })
    await openRun()
    await runTests()
    expect(hasRun()).toBe(false)
    expect(questions()).toEqual([
      ['Run the tests "Unit tests"?', { modal: true, detail: expect.stringContaining(COMMAND.command) }, 'Run'],
    ])
    await here.says('You did not agree')

    here.reply('Run the tests', 'Run')
    await runTests()
    expect(hasRun()).toBe(true)
    expect(questions()).toHaveLength(2)
    await runTests()
    expect(questions()).toHaveLength(2)

    settings({ commands: [{ ...COMMAND, command: `${COMMAND.command} --more` }] })
    await runTests()
    expect(questions()).toHaveLength(3)
    // It records more now, and the person has to know.
    settings({ commands: [COMMAND] }, { evidenceCapture: 'extended' })
    await runTests()
    expect(questions()).toHaveLength(4)
    expect(questions()[3]![1]).toMatchObject({ detail: expect.stringContaining('This project records output') })
  })

  it('never starts in a folder that is not trusted', async () => {
    settings({ commands: [COMMAND] })
    await openRun()
    vscode.workspace.isTrusted = false
    here.reply('Run the tests', 'Run')
    await runTests()
    expect(hasRun()).toBe(false)
    expect(questions()).toEqual([])
    await here.says('only in a folder that you trust')
  })

  it('shows signs that would hide what runs', async () => {
    settings({ commands: [{ ...COMMAND, command: 'npm test \u202etxt' }] })
    await openRun()
    await runTests()
    expect(questions()[0]![1]).toMatchObject({ detail: expect.stringContaining('npm test \\u{202e}txt') })
  })

  it('belongs to a run', async () => {
    here.start()
    await runTests()
    await here.says('No run is going on')
  })

  it('has to be in the settings', async () => {
    await openRun()
    await runTests()
    await here.says('does not say how it is tested yet')
  })

  it('is chosen when there are several', async () => {
    settings({ commands: [{ ...COMMAND, name: 'Browser' }, COMMAND] })
    await openRun()
    await runTests()
    expect(questions()).toEqual([])
    vscode.window.showQuickPick.mockResolvedValueOnce({ label: 'Unit tests' })
    here.reply('Run the tests "Unit tests"', 'Run')
    await runTests()
    expect(hasRun()).toBe(true)
  })

  it('stops when the person cancels it', async () => {
    await here.folder.write(
      'runner.mjs',
      `import { writeFileSync } from 'node:fs'\nwriteFileSync('ran', '')\nsetTimeout(() => {}, 60000)`,
    )
    settings({ commands: [COMMAND] })
    await openRun()
    here.reply('Run the tests', 'Run')
    const running = runTests()
    await vi.waitFor(() => expect(hasRun()).toBe(true), 10_000)
    await runTests()
    await here.says('Tests are running here already')
    vscode.cancelProgress()
    await running
    await here.says('Unit tests: The tests were stopped.')
  })
})

describe('what is sent', () => {
  it('is only facts in a project that records no more', async () => {
    settings({ commands: [COMMAND] })
    const run = await openRun()
    here.reply('Run the tests', 'Run')
    await runTests()
    await here.says('Unit tests: 2 of 4 tests failed. 1 file could not be loaded.')
    const items = sent()
    expect(items.map(({ type }) => type)).toEqual([...Array(6).fill('test.finished'), 'command.finished'])
    expect(items[0]).toMatchObject({ name: 'vitest/broken.test.js could not be loaded', result: 'failed' })
    expect(items.at(-1)).toMatchObject({ exitCode: 1, durationMs: expect.any(Number) })
    expect(JSON.stringify(items)).not.toContain('content')
    expect(here.platform.evidence[0]!.clientId).toBe(run.run.clientId)

    const [report] = here.platform.testRuns
    expect(report).toMatchObject({
      clientId: run.run.clientId,
      name: 'Unit tests',
      counts: { passed: 2, failed: 2, skipped: 1, broken: 1 },
      exitCode: 1,
      problem: null,
    })
    expect(report!.results.slice(0, 3).map(({ status }) => status)).toEqual(['failed', 'failed', 'failed'])
    // Two runs can still be compared, without anybody reading the error.
    expect(report!.results[0]!.signature).toMatch(/^[0-9a-f]{16}$/)
    expect(JSON.stringify(report)).not.toMatch(/"(error|stack|command)"/)
  })

  it('is everything in a project that records it, without the values of the .env file', async () => {
    settings({ commands: [COMMAND] }, { evidenceCapture: 'extended' })
    await openRun()
    here.reply('Run the tests', 'Run')
    await runTests()
    await vi.waitFor(() => expect(sent()).toHaveLength(7))
    expect(sent().at(-1)).toMatchObject({
      command: COMMAND.command,
      content: expect.stringMatching(/^connected with \*\*\*/),
    })
    const [report] = here.platform.testRuns
    expect(report).toMatchObject({ command: COMMAND.command })
    expect(report!.results[0]!.error).toBeTruthy()
    const text = JSON.stringify([sent(), report])
    expect(text).not.toContain('blue-horse-battery')
    expect(text).not.toContain(here.folder.root)
    expect(text).toContain('expected +0 to be 1')
  })

  it('is said when it does not arrive', async () => {
    settings({ commands: [COMMAND] })
    const run = await openRun()
    here.reply('Run the tests', 'Run')
    here.platform.runs.splice(here.platform.runs.indexOf(run), 1)
    await runTests()
    await here.says('The results could not be sent to the platform.')
  })
})

it('sums up a run in one line', () => {
  const counts = { passed: 3, failed: 0, skipped: 1, broken: 0 }
  expect(summaryOf({ name: 'A', counts, passed: true, problem: null })).toBe('A: All 3 tests passed, 1 skipped.')
  expect(summaryOf({ name: 'A', counts, passed: false, problem: 'No report.' })).toBe('A: No report.')
})
