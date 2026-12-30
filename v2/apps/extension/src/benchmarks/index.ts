// Benchmarks in VS Code: the commands, the questions before something runs, and the status bar.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { testSettingsOf, type AddBenchmarkTaskInput, type ProjectDetails } from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import { COMMANDS } from '../commands.js'
import { visible } from '../debug/desk.js'
import { gitPath } from '../discovery/branch.js'
import { benchmarkPage, qualityPage } from '../links.js'
import { openPage, withPlatform, type PlatformAccess } from '../signIn.js'
import { Stopped } from './commands.js'
import { Repository, RepositoryProblem, type MergedChange } from './repository.js'
import { BenchmarkRunner, type BenchmarkDeps, type BenchmarkProgress, type BenchmarkUi } from './runner.js'
import { checkTask, draftOf, installsFor, readDraft, storyIn, testsAmong } from './task.js'

const RUN = 'Run'
const SKIP = 'Skip'
const CHECK = 'Check the task'
const GO_ON = 'Go on'
const SEE = 'See the results'
const OPEN_QUALITY = 'Open Quality page'

/** The name does not say what it is for: an agent that knows that it is tried may work otherwise. */
const homeFolder = () => join(homedir(), 'adlc-work')

export interface BenchmarksDeps extends PlatformAccess, Pick<BenchmarkDeps, 'runs' | 'place'> {
  /** Of this computer. */
  memento: vscode.Memento
  home?: string
}

export interface Benchmarks {
  runner: BenchmarkRunner
  /** Runs a benchmark for a link of the web app. The person sees first what will happen. */
  openLink: (parameters: URLSearchParams) => Promise<void>
  disposables: vscode.Disposable[]
}

const { window } = vscode
const listed = (commands: readonly string[]) => commands.map((command) => `  ${command}`).join('\n')

export function progressContent({ name, at, all, setup, isStopped }: BenchmarkProgress) {
  return {
    text: isStopped ? `$(debug-pause) Benchmark ${at} of ${all}` : `$(beaker) Benchmark ${at} of ${all}`,
    tooltip:
      `${name}\nTry ${at} of ${all}, with ${setup}\n` +
      (isStopped ? 'It does not go on by itself. Click to continue' : 'Click to see the results so far'),
  }
}

function uiOf(item: vscode.StatusBarItem, output: vscode.OutputChannel, webUrl: () => string | null): BenchmarkUi {
  return {
    askToRun: async ({ name, left, all, setups, commands, folder }) => {
      const detail = [
        `${left === all ? `It needs ${all} runs` : `${left} of ${all} runs are left`}, one after the other, with ` +
          `${setups.join(' and ')}. They use your subscriptions of the coding agents.`,
        `Each run gets a new folder in ${folder} that has only the files the task starts with. The folder opens in ` +
          'another window and is deleted after the next run. Your open folder stays as it is.',
        `VS Code asks whether you trust the new folder. Trust its parent folder too, and it asks only once.`,
        'Nobody has to approve plans in these runs. The rules of the project still hold. Claude Code and some others ' +
          'wait until you send the first message of a run.',
        `These commands run with your rights, without another question:\n\n${listed(commands)}`,
      ].join('\n\n')
      return (await window.showWarningMessage(`Run the benchmark "${name}"?`, { modal: true, detail }, RUN)) === RUN
    },
    askToSkip: async (name) => {
      const detail = 'A run that is at work on it is cancelled. The try counts for nothing, and cannot be done again.'
      return (await window.showWarningMessage(`Skip this try of "${name}"?`, { modal: true, detail }, SKIP)) === SKIP
    },
    whileShowing: (title, work) => Promise.resolve(withProgress(title, (signal) => work(signal))),
    openFolder: async (path, where) =>
      void (await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(path), {
        ...(where === 'new' ? { forceNewWindow: true } : { forceReuseWindow: true }),
      })),
    showProgress: (progress) => {
      if (!progress) return item.hide()
      const { text, tooltip } = progressContent(progress)
      item.text = text
      item.tooltip = tooltip
      item.command = COMMANDS.runBenchmark
      item.show()
    },
    offerResults: (message, benchmark) =>
      void Promise.resolve(window.showInformationMessage(message, SEE)).then((choice) => {
        const url = webUrl()
        if (choice && url) void openPage(benchmarkPage(url, benchmark))
      }),
    showOutput: (title, text) => showOutput(output, title, text),
    inform: (message) => void window.showInformationMessage(message),
    warn: (message) => void window.showWarningMessage(message),
  }
}

function showOutput(channel: vscode.OutputChannel, title: string, text: string): void {
  channel.clear()
  channel.append(`${title}\n\n${text}`)
  channel.show(true)
}

/** Shows a notice in which the person can stop the work. */
function withProgress<T>(
  title: string,
  work: (signal: AbortSignal, report: (message: string) => void) => Promise<T>,
): Thenable<T> {
  const options = { location: vscode.ProgressLocation.Notification, title, cancellable: true }
  return window.withProgress(options, async (progress, token) => {
    const stop = new AbortController()
    const subscription = token.onCancellationRequested(() => stop.abort())
    try {
      return await work(stop.signal, (message) => progress.report({ message }))
    } finally {
      subscription.dispose()
    }
  })
}

export function registerBenchmarks({
  connection,
  ready,
  runs,
  place,
  memento,
  home = homeFolder(),
}: BenchmarksDeps): Benchmarks {
  const access = { connection, ready }
  const item = window.createStatusBarItem('adlc.benchmark', vscode.StatusBarAlignment.Left)
  item.name = `${PLATFORM_NAME} benchmark`
  const output = window.createOutputChannel(`${PLATFORM_NAME} benchmarks`)
  const runner = new BenchmarkRunner({
    call: connection.call.bind(connection) as BenchmarkDeps['call'],
    runs,
    ui: uiOf(item, output, () => connection.webUrl),
    place,
    root: () => vscode.workspace.workspaceFolders?.find(({ uri }) => uri.scheme === 'file')?.uri.fsPath ?? null,
    gitPath,
    memento,
    state: () => connection.state,
    home,
  })

  const run = () =>
    withPlatform(access, 'run a benchmark', async (webUrl) => {
      const mine = runner.benchmark
      if (mine) {
        await runner.run(mine.projectKey, mine.id)
        const { benchmark } = await connection.call((client) => client.benchmark(mine.projectKey, mine.id))
        if (benchmark.status !== 'running') return
        const choice = await window.showInformationMessage(`${benchmark.name} is at work in this window.`, SEE)
        if (choice) await openPage(benchmarkPage(webUrl, mine))
        return
      }
      const project = await pickProject(access)
      if (!project) return
      const { key } = project.project
      const { benchmarks } = await connection.call((client) => client.benchmarks(key))
      const open = benchmarks.filter(({ status }) => status !== 'finished')
      if (open.length === 0) {
        const choice = await window.showInformationMessage(
          `${key} has no benchmark that is still to run. You can make one on the Quality page.`,
          OPEN_QUALITY,
        )
        if (choice) await openPage(qualityPage(webUrl, key))
        return
      }
      const items = open.map(({ id, name, doneCount, tryCount, setups }) => ({
        label: name,
        description: `${doneCount} of ${tryCount} done`,
        detail: setups.join(', '),
        id,
      }))
      const chosen = await window.showQuickPick(items, { placeHolder: 'Which benchmark?' })
      if (chosen) await runner.run(key, chosen.id)
    })

  return {
    runner,
    openLink: async (parameters) => {
      const [project, id] = [parameters.get('project'), parameters.get('id')]
      if (project && id) await runner.run(project, id)
    },
    disposables: [
      item,
      output,
      vscode.commands.registerCommand(COMMANDS.runBenchmark, run),
      vscode.commands.registerCommand(COMMANDS.stopBenchmark, () => runner.stop()),
      vscode.commands.registerCommand(COMMANDS.skipTry, () => runner.skip()),
      vscode.commands.registerCommand(COMMANDS.makeBenchmarkTask, () => makeTask(access, { place, output, home })),
      vscode.workspace.onDidGrantWorkspaceTrust(() => void runner.look()),
    ],
  }
}

const tell = (message: string) => void window.showInformationMessage(message)

/** One that the person leads. Undefined when there is none, or when they changed their mind. */
async function pickProject({ connection }: PlatformAccess): Promise<ProjectDetails | undefined> {
  const { projects } = await connection.call((client) => client.projects())
  // An org admin has no role in a project that they are not a member of. The platform decides in any case.
  const led = projects.filter(({ role }) => role !== 'developer' && role !== 'viewer')
  if (led.length === 0) {
    tell('Benchmarks are for the owners and leads of a project. You lead none.')
    return undefined
  }
  if (led.length === 1) return led[0]
  const items = led.map((value) => ({ label: value.project.key, description: value.project.name, value }))
  return (await window.showQuickPick(items, { placeHolder: 'In which project?' }))?.value
}

/** Up to five commands, one after the other. Undefined when the person changed their mind. */
async function askForCommands(title: string, prompt: string, first: string, isNeeded: boolean) {
  const commands: string[] = []
  for (let value = first; commands.length < 5; value = '') {
    const input = await window.showInputBox({
      title,
      prompt: commands.length === 0 ? prompt : 'Another one after it? Leave it empty to go on.',
      value,
      ignoreFocusOut: true,
      validateInput: (text) =>
        text.trim().length > 500
          ? 'Use at most 500 characters.'
          : isNeeded && commands.length === 0 && !text.trim()
            ? 'At least one command is needed.'
            : undefined,
    })
    if (input === undefined) return undefined
    if (!input.trim()) return isNeeded && commands.length === 0 ? undefined : commands
    commands.push(input.trim())
  }
  return commands
}

/** What was merged, as a task: with its story as the text, and its tests as the check. */
async function makeTask(
  access: PlatformAccess,
  { place, output, home }: Pick<BenchmarksDeps, 'place'> & { output: vscode.OutputChannel; home: string },
): Promise<void> {
  await withPlatform(access, 'make a task', async () => {
    const at = await place()?.git.place()
    if (!at) return tell('Open the repository of the project first, in a folder that you trust.')
    const project = await pickProject(access)
    if (!project) return
    const { key, settings } = project.project
    const repository = new Repository(at.root, gitPath)

    const changes = await repository.changes()
    if (changes.length === 0) return tell('This repository has no merged change yet.')
    const items = changes.map((change) => ({
      label: change.subject,
      description: change.sha.slice(0, 7),
      change,
    }))
    const change = (await window.showQuickPick(items, { placeHolder: 'Which merged change solved the task?' }))?.change
    if (!change) return

    const files = await repository.filesOf(change)
    const tests = testsAmong(files)
    const picked = await window.showQuickPick(
      files.map((label) => ({ label, picked: tests.includes(label) })),
      {
        placeHolder: 'Which files are its tests? They are put into the folder after an agent is done',
        canPickMany: true,
      },
    )
    if (!picked) return
    if (picked.length === 0) return tell('Without tests, nobody can say whether an agent solved the task.')

    const written = await writeTask(await firstText(access, key, change))
    if (!written) return
    const prepare = await askForCommands(
      'What makes the folder ready?',
      'It runs before an agent starts, because the folder has only what git has. Leave it empty when nothing is needed.',
      installsFor(await repository.namesAt(change.parent))[0] ?? '',
      false,
    )
    if (!prepare) return
    const commands = await askForCommands(
      'What checks the result?',
      'It runs after an agent is done, from the root of the repository. The task is solved when it succeeds.',
      testSettingsOf(settings).commands[0]?.command ?? '',
      true,
    )
    if (!commands) return

    const content = {
      ...written,
      startCommit: change.parent,
      solutionCommit: change.sha,
      testFiles: picked.map(({ label }) => label),
      prepare,
      commands,
    }
    const detail =
      `The tests should fail before the change and pass with it. Both are tried now, in new folders in ${home} that ` +
      'are deleted afterwards. Your open folder stays as it is.\n\n' +
      `These commands run with your rights:\n\n${listed([...prepare, ...commands].map(visible))}`
    if ((await window.showWarningMessage('Check the task?', { modal: true, detail }, CHECK)) !== CHECK) return
    if (await isGoodTask(repository, content, output, home)) await save(access, key, content)
  })
}

async function firstText({ connection }: PlatformAccess, projectKey: string, change: MergedChange): Promise<string> {
  const number = storyIn(change, projectKey)
  const found = number
    ? await connection.call((client) => client.story(projectKey, Number(number))).catch(() => null)
    : null
  if (!found) return draftOf(change.subject, change.body)
  const { title, description, acceptanceCriteria } = found.story
  const criteria = acceptanceCriteria.map(({ text }) => `- ${text}`).join('\n')
  return draftOf(title, [description, criteria && `Acceptance criteria:\n\n${criteria}`].filter(Boolean).join('\n\n'))
}

/** The person writes in an editor, because a task is longer than a line. */
async function writeTask(first: string) {
  const document = await vscode.workspace.openTextDocument({ language: 'markdown', content: first })
  await window.showTextDocument(document)
  const hint =
    'Write the task as an agent should get it: what has to be different, not how it was solved. The first line is the ' +
    'title.'
  for (let problem = ''; ;) {
    const choice = await window.showInformationMessage([problem, hint].filter(Boolean).join(' '), GO_ON, 'Cancel')
    if (choice !== GO_ON) return null
    const read = readDraft(document.getText())
    if (!('problem' in read)) return read
    problem = read.problem
  }
}

async function isGoodTask(
  repository: Repository,
  content: Parameters<typeof checkTask>[1],
  output: vscode.OutputChannel,
  home: string,
): Promise<boolean> {
  try {
    const check = await withProgress('Checking the task', (signal, onStep) =>
      checkTask(repository, content, { home, signal, onStep }),
    )
    if (check.isGood) return true
    showOutput(output, 'What the commands said', check.output)
    void window.showWarningMessage(`The task was not saved. ${check.problem}`)
  } catch (error) {
    if (error instanceof Stopped) tell('Stopped. The task was not saved.')
    else if (error instanceof RepositoryProblem) void window.showWarningMessage(error.message)
    else throw error
  }
  return false
}

async function save(
  { connection }: PlatformAccess,
  projectKey: string,
  content: Omit<AddBenchmarkTaskInput, 'check'>,
): Promise<void> {
  const check = { startFailed: true, solutionPassed: true } as const
  const task = await connection.call((client) => client.addBenchmarkTask(projectKey, { ...content, check }))
  const choice = await window.showInformationMessage(
    `"${task.title}" is saved: its tests fail before the change and pass with it. Use it in a benchmark on the Quality page.`,
    OPEN_QUALITY,
  )
  if (choice && connection.webUrl) await openPage(qualityPage(connection.webUrl, projectKey))
}
