// The tests of the project in VS Code: the question before a command runs, the progress, and the command itself.
import * as vscode from 'vscode'
import { COMMANDS } from '../commands.js'
import { PlatformError } from '../platform/client.js'
import { CommandProblem } from './command.js'
import { TestDesk, type CommandQuestion, type DeskDeps, type RunTestsInput } from './desk.js'
import type { TestOutcome } from './testRun.js'

const RUN = 'Run'

export async function confirmCommand(question: CommandQuestion): Promise<boolean> {
  const { projectKey, name, command, folder, server, sendsOutput } = question
  const where = (path: string) => (path ? `the folder ${path}` : 'the open folder')
  const detail = [
    command,
    `It runs in ${where(folder)} with your rights. It comes from the settings of the project ${projectKey}.`,
    server &&
      `When nothing answers at ${server.healthUrl}, this is started before it in ${where(server.folder)}, and ` +
        `stopped after it:\n\n${server.command}`,
    sendsOutput
      ? 'This project records output: the results go to ADLC with the output, the logs and the errors of the ' +
        'browser. Secrets that ADLC recognises are taken out before.'
      : 'Only names and results go to ADLC. The output stays on this computer.',
    'You are asked again when any of this changes.',
  ]
  const options = { modal: true, detail: detail.filter(Boolean).join('\n\n') }
  return (await vscode.window.showWarningMessage(`Run the tests "${name}"?`, options, RUN)) === RUN
}

/** One line about a test run. */
export function summaryOf({
  name,
  counts,
  passed,
  problem,
}: Pick<TestOutcome, 'name' | 'counts' | 'passed' | 'problem'>) {
  const { failed, broken, skipped } = counts
  const all = counts.passed + failed
  const parts: string[] = []
  if (failed > 0) parts.push(`${failed} of ${all} tests failed.`)
  if (broken > 0) parts.push(`${broken} ${broken === 1 ? 'file' : 'files'} could not be loaded.`)
  if (problem) parts.push(problem)
  if (passed) parts.push(`All ${all} tests passed${skipped > 0 ? `, ${skipped} skipped` : ''}.`)
  // The exit code of a run whose tests failed says nothing more.
  return `${name}: ${parts.join(' ') || 'The tests did not pass.'}`
}

/** Runs tests with a notice in which the person can stop them. */
export function withNotice(desk: TestDesk, input: RunTestsInput = {}): Promise<TestOutcome> {
  const options = { location: vscode.ProgressLocation.Notification, title: 'Running tests', cancellable: true }
  return Promise.resolve(
    vscode.window.withProgress(options, async (_progress, token) => {
      const stop = new AbortController()
      const subscription = token.onCancellationRequested(() => stop.abort())
      const signal = input.signal ? AbortSignal.any([input.signal, stop.signal]) : stop.signal
      try {
        return await desk.run({ ...input, signal })
      } finally {
        subscription.dispose()
      }
    }),
  )
}

async function chosenCommand(desk: TestDesk): Promise<string | undefined | null> {
  const { commands } = (await desk.settings()).settings
  if (commands.length < 2) return undefined
  const items = commands.map(({ name, command }) => ({ label: name, description: command }))
  return (await vscode.window.showQuickPick(items, { placeHolder: 'Which tests?' }))?.label ?? null
}

export function registerTests(deps: Omit<DeskDeps, 'confirm'>): { desk: TestDesk; disposables: vscode.Disposable[] } {
  const desk = new TestDesk({ ...deps, confirm: confirmCommand })
  const runTests = async () => {
    try {
      const name = await chosenCommand(desk)
      if (name === null) return
      const outcome = await withNotice(desk, { name })
      const message = [summaryOf(outcome), ...outcome.notes].join(' ')
      if (outcome.passed) void vscode.window.showInformationMessage(message)
      else void vscode.window.showWarningMessage(message)
    } catch (error) {
      const isKnown = error instanceof CommandProblem || error instanceof PlatformError
      void vscode.window.showWarningMessage(isKnown ? error.message : 'The tests could not be run.')
    }
  }
  return { desk, disposables: [vscode.commands.registerCommand(COMMANDS.runTests, runTests)] }
}
