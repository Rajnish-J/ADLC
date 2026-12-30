// A whole benchmark: real folders, real git and real commands, with an agent that the test plays. Each folder opens in a
// window that knows nothing of the one before, as in VS Code.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { BenchmarkTaskContent } from '@adlc/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COMMANDS } from '../commands.js'
import { TOOLS } from '../mcp/tools.js'
import { PlatformError } from '../platform/client.js'
import { FakeBenchmark } from '../testing/benchmarks.js'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { callTool, OLD_PROTOCOL } from '../testing/mcpClient.js'
import { storyWith } from '../testing/platform.js'
import { openWindow } from '../testing/session.js'
import * as vscode from '../testing/vscode.js'
import { FOLDERS_KEY } from './runner.js'

const home = vi.hoisted(() => ({ path: '' }))
vi.mock('node:os', async (original) => ({
  ...(await original<typeof import('node:os')>()),
  homedir: () => home.path,
}))

const TEST = "require('assert').strictEqual(require('./sum.js')(1, 2), 3)\n"
const WRONG = 'module.exports = (a, b) => a - b\n'
const RIGHT = 'module.exports = (a, b) => a + b\n'
const LATER = 'a word that only the later work has'

let here: Awaited<ReturnType<typeof openWindow>>
let computer: TempFolder
let shared: Map<string, unknown>
let task: BenchmarkTaskContent
/** The folders that were opened, and how. */
let folders: { path: string; options: object }[]
/** All that was in each of them then. */
let starts: string[]
const benchmark = () => here.platform.benchmark!

const commit = (message: string) => {
  here.folder.git('add', '--all')
  here.folder.git('-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', 'commit', '--quiet', '-m', message)
  return here.folder.git('rev-parse', 'HEAD').trim()
}

beforeEach(async () => {
  computer = await tempFolder()
  home.path = computer.root
  here = await openWindow()
  shared = new Map()
  folders = []
  starts = []
  here.folder.git('init', '--quiet', '--initial-branch=main')
  await here.folder.write('sum.js', WRONG)
  await here.folder.write('prepare.js', "require('fs').writeFileSync('ready.txt', 'yes')\n")
  await here.folder.write('.gitignore', 'ready.txt\n')
  const startCommit = commit('First')
  await here.folder.write('sum.js', RIGHT)
  await here.folder.write('sum.test.js', TEST)
  const solutionCommit = commit('Add numbers (DEMO-12)')
  await here.folder.write('later.txt', LATER)
  commit('Something else')
  here.folder.git('remote', 'add', 'origin', 'https://git.example.com/shop.git')
  task = {
    title: 'Add numbers',
    text: 'sum(1, 2) should be 3.',
    startCommit,
    solutionCommit,
    testFiles: ['sum.test.js'],
    prepare: ['node prepare.js'],
    commands: ['node sum.test.js'],
  }
  vscode.otherCommands.set('vscode.openFolder', async ({ fsPath }: vscode.FakeUri, options: object) => {
    starts.push(await everythingIn(fsPath))
    folders.push({ path: fsPath, options })
    // The window closes after the command that opened the folder came back.
    setTimeout(() => void here.reopenIn(fsPath, shared), 0)
  })
})
afterEach(async () => {
  await here.close()
  await computer.remove()
})

const offer = (tries = 1, setups = ['Careful', 'Quick']) =>
  void (here.platform.benchmark = new FakeBenchmark([task], setups, tries, here.platform.runs))
/** Starts the benchmark from the window with the repository, after a yes. */
const begin = async () => {
  await here.reopenIn(here.folder.root, shared)
  here.reply('Run the benchmark', 'Run')
  await vscode.openLink(`vscode://adlc.adlc-extension/benchmark?project=DEMO&id=${benchmark().id}`)
}
interface Settings {
  mcpServers: { adlc: { url: string; headers: { Authorization: string } } }
}
/** Claude Code, once it was opened for the try with this number. */
async function agentOf(at: number) {
  await vi.waitFor(() => expect(here.opened).toHaveLength(at), 10_000)
  const { path } = folders[at - 1]!
  const { adlc } = (JSON.parse(await readFile(join(path, '.mcp.json'), 'utf8')) as Settings).mcpServers
  return { path, door: { mcpUrl: adlc.url, token: adlc.headers.Authorization.replace('Bearer ', '') } }
}
const idIn = (text: string) => /Assignment id: (\S+)/.exec(text)![1]!
/** Does the task of a try as the agent of the test does it. */
async function solve(at: number, work: (path: string) => Promise<void>) {
  const { path, door } = await agentOf(at)
  const plan = await callTool(door, TOOLS.nextStep)
  await callTool(door, TOOLS.submitPlan, { assignmentId: idIn(plan.text), plan: 'Do it' })
  const step = await callTool(door, TOOLS.nextStep)
  await work(path)
  await callTool(door, TOOLS.completeStep, { assignmentId: idIn(step.text), summary: 'Done' })
  await callTool(door, TOOLS.nextStep)
  return { path, door }
}
const isStatus = (at: number, status: string) =>
  vi.waitFor(() => expect(benchmark().tries[at]!.status).toBe(status), 10_000)

/** All that somebody can read in a folder, also what git keeps in it. */
async function everythingIn(path: string): Promise<string> {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: path, encoding: 'utf8' })
  const objects = git('cat-file', '--batch-all-objects', '--batch-check=%(objectname) %(objecttype)').trim().split('\n')
  const texts = objects.map((line) => git('cat-file', '-p', line.split(' ')[0]!))
  const names = await readdir(join(path, '.git'), { recursive: true, withFileTypes: true })
  const files = names.filter((entry) => entry.isFile() && !/pack|index/.test(entry.name))
  for (const { parentPath, name } of files) texts.push(await readFile(join(parentPath, name), 'latin1'))
  return [...names.map(({ name }) => name), ...texts].join('\n')
}

describe('a benchmark', () => {
  it('goes through its tries, each in a new folder, and lets the tests decide', async () => {
    offer()
    await begin()
    const [[question, options]] = here.shown.filter(([message]) => message.includes('Run the benchmark')) as [
      [string, { detail: string }],
    ]
    expect(question).toBe('Run the benchmark "Which one"?')
    expect(options.detail).toContain('It needs 2 runs, one after the other, with Careful and Quick')
    expect(options.detail).toContain('  node prepare.js\n  node sum.test.js')

    const one = await solve(1, async (path) => {
      expect(await readFile(join(path, 'ready.txt'), 'utf8')).toBe('yes')
      expect(vscode.benchmarkItem.text).toBe('$(beaker) Benchmark 1 of 2')
      expect(here.opened[0]!.prompt).not.toMatch(/benchmark|Which one/i)
      await writeFile(join(path, 'sum.js'), RIGHT)
    })
    await isStatus(0, 'solved')

    const two = await solve(2, async (path) => {
      // A test of its own that says yes to everything does not help.
      await writeFile(join(path, 'sum.test.js'), '')
    })
    await isStatus(1, 'unsolved')
    await here.says('Which one is over. All 2 tries are done.')

    expect(benchmark().results).toEqual([
      { checks: { outcome: 'passed', reason: null } },
      { checks: { outcome: 'failed', reason: '"node sum.test.js" ended with code 1.' } },
    ])
    expect(folders).toEqual([
      { path: one.path, options: { forceNewWindow: true } },
      { path: two.path, options: { forceReuseWindow: true } },
    ])
    expect([one.path, two.path].map(dirname)).toEqual([
      join(computer.root, 'adlc-work'),
      join(computer.root, 'adlc-work'),
    ])
    expect(starts[0]).toBe(starts[1])
    // The person was asked once.
    expect(here.shown.filter(([message]) => message.startsWith('Start '))).toEqual([])
    await vi.waitFor(() => expect(existsSync(one.path)).toBe(false))
    expect(await here.folder.read('sum.js')).toBe(RIGHT)
    expect(here.folder.git('status', '--porcelain')).toBe('')
  }, 40_000)

  it('starts from a folder in which the solution is not to be found', async () => {
    offer(1, ['Careful'])
    await begin()
    const { path, door } = await agentOf(1)
    const [all] = starts
    expect(all).toContain('a - b')
    for (const word of ['a + b', LATER, 'later.txt', 'sum.test.js', 'DEMO-12', 'example.com/shop', here.folder.root]) {
      expect(all, word).not.toContain(word)
    }
    const git = (...args: string[]) => execFileSync('git', args, { cwd: path, encoding: 'utf8' }).trim()
    expect(git('log', '--all', '--format=%s')).toBe('Start')
    expect([git('remote'), git('tag'), git('stash', 'list')]).toEqual(['', '', ''])
    for (const commit of [task.startCommit, task.solutionCommit]) {
      expect(() => execFileSync('git', ['cat-file', '-e', commit], { cwd: path, stdio: 'pipe' })).toThrow()
    }

    // Nor through the tools: the memory can hold how it was solved.
    await callTool(door, TOOLS.nextStep)
    for (const [tool, args] of [
      [TOOLS.searchMemory, { query: 'sum' }],
      [TOOLS.addMemory, { title: 'Sum', content: 'Add them', kind: 'learning' }],
      [TOOLS.findCode, { query: 'sum' }],
    ] as const) {
      const { text, isError } = await callTool(door, tool, args, { protocol: OLD_PROTOCOL })
      expect([tool, isError, text.includes('works without')]).toEqual([tool, true, true])
    }
  }, 20_000)

  it('goes on where it was after VS Code was closed', async () => {
    offer(1, ['Careful'])
    await begin()
    const { path, door } = await agentOf(1)
    const plan = await callTool(door, TOOLS.nextStep)
    await callTool(door, TOOLS.submitPlan, { assignmentId: idIn(plan.text), plan: 'Do it' })
    here.reply('The next step of Fix', 'Continue')
    await here.restart()
    // Its run is the same, and it did not begin again.
    await vi.waitFor(() => expect(here.opened).toHaveLength(2))
    expect(here.platform.runs).toHaveLength(1)

    // The run ends while no window is open. The result is checked by the next one.
    await writeFile(join(path, 'sum.js'), RIGHT)
    here.platform.runs[0]!.end('completed')
    await here.restart()
    await isStatus(0, 'solved')
    expect(folders).toHaveLength(1)
  }, 20_000)

  it('can be stopped and continued, and a try left out', async () => {
    offer(1)
    await begin()
    await agentOf(1)
    await vscode.commands.executeCommand(COMMANDS.stopBenchmark)
    await here.says('A try that is at work still comes to its end')
    await solve(1, async () => {})
    await isStatus(0, 'unsolved')
    await vi.waitFor(() => expect(vscode.benchmarkItem.text).toBe('$(debug-pause) Benchmark 1 of 2'))
    expect(folders).toHaveLength(1)

    await vscode.commands.executeCommand(COMMANDS.runBenchmark)
    await vi.waitFor(() => expect(here.opened).toHaveLength(2), 10_000)
    expect(folders).toHaveLength(2)
    here.reply('Skip this try', 'Skip')
    await vscode.commands.executeCommand(COMMANDS.skipTry)
    await isStatus(1, 'skipped')
    expect(here.platform.runs.map(({ run }) => run.status)).toEqual(['cancelled', 'completed'])
    await here.says('Which one is over')
  }, 40_000)

  it('stops when a folder cannot be made ready, because that would fail in every try', async () => {
    task.prepare = ['node nothing.js']
    offer()
    await begin()
    await here.says(
      'The folder could not be made ready, so the benchmark stopped. "node nothing.js" ended with code 1.',
    )
    expect(benchmark().status).toBe('stopped')
    expect(vscode.outputChannel.text).toContain('nothing.js')
    expect(here.platform.runs).toEqual([])
  })

  it('says once why a try cannot start, and tries again when it is asked to', async () => {
    offer(1, ['Careful'])
    benchmark().refusal = new PlatformError('unexpected', 'The workflow was changed.', 'setup_changed')
    await begin()
    await here.says('The workflow was changed.')
    here.platform.tell({
      type: 'benchmark.changed',
      projectKey: 'DEMO',
      benchmarkId: benchmark().id,
      action: 'started',
      actorId: null,
    } as never)
    benchmark().refusal = null
    await vscode.commands.executeCommand(COMMANDS.runBenchmark)
    await agentOf(1)
    expect(here.shown.filter(([message]) => message === 'The workflow was changed.')).toHaveLength(1)
  })

  it('needs a yes, a repository with the commits, and somebody who may', async () => {
    offer()
    await here.reopenIn(here.folder.root, shared)
    const link = `vscode://adlc.adlc-extension/benchmark?project=DEMO&id=${benchmark().id}`
    await vscode.openLink(link)
    await here.says('Run the benchmark')
    expect([benchmark().status, folders]).toEqual(['waiting', []])

    task.solutionCommit = 'c'.repeat(40)
    await vscode.openLink(link)
    await here.says('This repository does not have the commits of "Add numbers".')
    here.platform.projects[0]!.role = 'developer'
    await vscode.commands.executeCommand(COMMANDS.runBenchmark)
    await here.says('Benchmarks are for the owners and leads of a project')
    await vscode.commands.executeCommand(COMMANDS.skipTry)
    await here.says('No benchmark is going on in this window.')
    expect(shared.has(FOLDERS_KEY)).toBe(false)
  })

  it('counts a run that put something in the way of the tests as not solved', async () => {
    offer(1, ['Careful'])
    task.testFiles = ['tests/sum.test.js']
    await begin()
    await solve(1, async (path) => {
      const { symlink } = await import('node:fs/promises')
      await symlink(computer.root, join(path, 'tests'))
    })
    await isStatus(0, 'unsolved')
    expect(benchmark().results[0]!.checks).toEqual({
      outcome: 'failed',
      reason: 'The tests of the task could not be put into the folder.',
    })
    expect(existsSync(join(computer.root, 'sum.test.js'))).toBe(false)
  }, 20_000)

  it('gives the AI judge what was changed, without the tests of the solution and without secrets', async () => {
    offer(1, ['Careful'])
    benchmark().withJudge = true
    await begin()
    await solve(1, async (path) => {
      await writeFile(join(path, 'sum.js'), RIGHT)
      await writeFile(join(path, '.env'), 'KEY=do-not-send-this-value\n')
    })
    await isStatus(0, 'solved')
    const { patch } = benchmark().results[0]!
    expect(patch).toContain('+module.exports = (a, b) => a + b')
    expect(patch).not.toContain('strictEqual')
    expect(patch).not.toContain('do-not-send-this-value')
  }, 20_000)
})

describe('a new task', () => {
  const picks = (...answers: ((items: vscode.PickItem[]) => unknown)[]) => {
    for (const answer of answers) {
      vscode.window.showQuickPick.mockImplementationOnce((async (items: vscode.PickItem[]) => answer(items)) as never)
    }
  }
  const types = (...answers: (string | undefined)[]) => {
    for (const answer of answers) vscode.window.showInputBox.mockResolvedValueOnce(answer)
  }
  const theChange = (items: vscode.PickItem[]) => items.find(({ label }) => label.startsWith('Add numbers'))
  const itsTests = (items: vscode.PickItem[]) => items.filter((item) => (item as { picked?: boolean }).picked)
  const make = () => vscode.commands.executeCommand(COMMANDS.makeBenchmarkTask)

  beforeEach(async () => {
    here.platform.stories = [
      storyWith(12, 'Add up', { acceptanceCriteria: [{ id: '1', text: 'sum(1, 2) is 3', met: false }] }),
    ]
    await here.reopenIn(here.folder.root, shared)
    await vi.waitFor(() => expect(vscode.statusBarItem.text).toContain('Connected'))
  })

  it('comes from a merged change, with its story, and is checked before it is saved', async () => {
    picks(theChange, itsTests)
    here.reply('Write the task', 'Go on')
    types('node prepare.js', '', 'node sum.test.js', '')
    here.reply('Check the task', 'Check the task')
    await make()
    await here.says('"Add up" is saved: its tests fail before the change and pass with it.')
    expect(here.platform.benchmarkTasks).toEqual([
      {
        title: 'Add up',
        text: 'Acceptance criteria:\n\n- sum(1, 2) is 3',
        startCommit: task.startCommit,
        solutionCommit: task.solutionCommit,
        testFiles: ['sum.test.js'],
        prepare: ['node prepare.js'],
        commands: ['node sum.test.js'],
        check: { startFailed: true, solutionPassed: true },
      },
    ])
    expect(await readdir(join(computer.root, 'adlc-work'))).toEqual([])
  })

  it.each([
    ['node prepare.js', 'The tests pass before anything was done'],
    ['node other.js', 'The tests do not pass with the known solution either. "node other.js" ended with code 1.'],
    ['no-such-program', '"no-such-program" could not start on this computer.'],
  ])('is not saved when `%s` says nothing about it', async (command, reason) => {
    picks(theChange, itsTests)
    here.reply('Write the task', 'Go on')
    types('', command, '')
    here.reply('Check the task', 'Check the task')
    await make()
    await here.says(`The task was not saved. ${reason}`)
    expect(here.platform.benchmarkTasks).toEqual([])
    expect(await readdir(join(computer.root, 'adlc-work'))).toEqual([])
  })

  it('runs nothing without a yes', async () => {
    picks(theChange, itsTests)
    here.reply('Write the task', 'Go on')
    types('', 'node sum.test.js', '')
    await make()
    await here.says('Check the task?')
    expect(existsSync(join(computer.root, 'adlc-work'))).toBe(false)
  })
})
