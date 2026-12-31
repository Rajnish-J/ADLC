// The tests of the project, run for the run of this window: asks the person before a command runs for the first time,
// runs one at a time, and sends what came out. Knows nothing about VS Code.
import { createHash } from 'node:crypto'
import {
  evidenceSettingsOf,
  testSettingsOf,
  type EvidenceCapture,
  type TestCommand,
  type TestSettings,
} from '@adlc/contracts'
import { redactText } from '@adlc/core'
import { PlatformError, type PlatformClient } from '../platform/client.js'
import type { ActiveRunInfo } from '../runs/activeRun.js'
import { secretValuesIn } from '../runs/evidence.js'
import type { CallPlatform } from '../runs/material.js'
import { CommandProblem } from './command.js'
import { evidenceOf, sendEvidence } from './evidence.js'
import { reportOf, sendReport, type CleanReport } from './report.js'
import { runTests, type TestOutcome, type TestPlace, type TestTimes } from './testRun.js'

/** The commands that the person agreed to, in this workspace. */
export const CONFIRMED_KEY = 'adlc.confirmedCommands'
const CONFIRMED_MAX = 200

/** What the person is asked to agree to. */
export interface CommandQuestion {
  projectKey: string
  name: string
  /** Exactly what will run. */
  command: string
  /** From the open folder. Empty for that folder itself. */
  folder: string
  /** What is started before it, and the address that shows whether that is needed. */
  server: { command: string; folder: string; healthUrl: string } | null
  /** Whether output, logs and errors of the browser go to the platform as well. */
  sendsOutput: boolean
}

export interface DeskDeps {
  call: CallPlatform<Pick<PlatformClient, 'projects' | 'sendEvidence' | 'addTestRun'>>
  clientId: () => string
  activeRun: () => (ActiveRunInfo & { stepId?: string }) | null
  /** Whether the person paused the recording. Then only the results are sent. */
  isPaused?: () => boolean
  /** Sends what happened before the tests, so that it is in order. */
  beforeTests?: () => Promise<void>
  /** Null without a trusted folder on this computer. */
  place: () => TestPlace | null
  /** True when the person agrees. */
  confirm: (question: CommandQuestion) => Promise<boolean>
  memento: { get(key: string): unknown; update(key: string, value: unknown): PromiseLike<void> }
  /** The commands that the person agreed to for this folder before it was there, by `agreementOf`. */
  agreed?: () => readonly string[]
  times?: Partial<TestTimes>
  retryMs?: readonly number[]
}

export interface RunTestsInput {
  /** The name of the command. Can be left out when the project has only one. */
  name?: string | undefined
  /** Only these test files. */
  files?: readonly string[]
  signal?: AbortSignal
}

/** What came out, and what became of it. */
export interface SentOutcome extends TestOutcome {
  /** The same without secrets, for the platform and for a coding agent. */
  report: CleanReport
  cleanOutput: string
  /** The session in which the platform looks for the cause. Null when the tests passed, or when it does not know them. */
  sessionId: string | null
}

/** Signs that cannot be seen can make a command look like another one. */
export const visible = (text: string) =>
  text.replace(/[\p{Cf}\p{Zl}\p{Zp}]/gu, (sign) => `\\u{${sign.codePointAt(0)!.toString(16)}}`)

export class TestDesk {
  private current: Promise<unknown> | null = null
  private readonly closed = new AbortController()

  constructor(private readonly deps: DeskDeps) {}

  /** The test settings of the project of the run. */
  async settings(): Promise<{
    settings: TestSettings
    capture: EvidenceCapture
    run: ActiveRunInfo & { stepId?: string }
  }> {
    const run = this.deps.activeRun()
    if (!run) throw new CommandProblem('No run is going on in this window. The results belong to a run.')
    const { projects } = await this.deps.call((client) => client.projects())
    const found = projects.find(({ project }) => project.key === run.projectKey)?.project.settings
    if (!found) throw new CommandProblem(`The project ${run.projectKey} is not there any more.`)
    return { settings: testSettingsOf(found), capture: evidenceSettingsOf(found).evidenceCapture, run }
  }

  /** Runs a test command. Throws a CommandProblem or a PlatformError when it could not start. */
  async run(input: RunTestsInput = {}): Promise<SentOutcome> {
    if (this.current) throw new CommandProblem('Tests are running here already. Wait until they are done.')
    const work = this.work(input)
    this.current = work
    try {
      return await work
    } finally {
      this.current = null
    }
  }

  /** Stops the tests that run, with everything they started. */
  async dispose(): Promise<void> {
    this.closed.abort()
    await this.current?.catch(() => {})
  }

  private async work({ name, files = [], signal }: RunTestsInput): Promise<SentOutcome> {
    const { call, clientId, times, retryMs } = this.deps
    const { settings, capture, run } = await this.settings()
    const command = commandWith(settings, name)
    const stop = signal ? AbortSignal.any([signal, this.closed.signal]) : this.closed.signal
    await this.agree(settings, command, capture, run.projectKey)
    // Again: a question can stay open for long.
    const place = this.trusted()
    if (stop.aborted) throw new CommandProblem('The tests were not started.')
    await this.deps.beforeTests?.()
    const tested = await runTests(place, { settings, command, files, signal: stop, ...(times ? { times } : {}) })
    const secrets = await secretValuesIn(place.folder.root)
    const outcome: SentOutcome = {
      ...tested,
      report: reportOf(tested, secrets, place.folder.root, run.stepId),
      cleanOutput: redactText(tested.output, secrets) ?? '',
      sessionId: null,
    }
    // The window is closing.
    if (this.closed.signal.aborted) return outcome
    try {
      const options = {
        call,
        projectKey: run.projectKey,
        runId: run.runId,
        clientId: clientId(),
        capture: this.deps.isPaused?.() ? ('basic' as const) : capture,
        signal: this.closed.signal,
        ...(retryMs ? { retryMs } : {}),
      }
      await sendEvidence(evidenceOf(outcome, run.stepId), { ...options, secrets })
      outcome.sessionId = (await sendReport(outcome.report, options)).sessionId
    } catch (error) {
      const why = error instanceof PlatformError ? ` ${error.message}` : ''
      outcome.notes.push(`The results could not be sent to the platform.${why}`)
    }
    return outcome
  }

  private trusted(): TestPlace {
    const place = this.deps.place()
    if (!place) throw new CommandProblem('Tests run only in a folder that you trust. Open one first.')
    return place
  }

  /** Asks the person, unless they agreed to exactly this before. */
  private async agree(settings: TestSettings, command: TestCommand, capture: EvidenceCapture, projectKey: string) {
    const { memento, confirm, agreed } = this.deps
    const { folder } = this.trusted()
    const question = questionOf(settings, command, capture, projectKey)
    if (agreed?.().includes(agreementOf('', question, command))) return
    const key = agreementOf(folder.root, question, command)
    const stored = memento.get(CONFIRMED_KEY)
    const known = Array.isArray(stored) ? stored.filter((one): one is string => typeof one === 'string') : []
    if (known.includes(key)) return
    if (!(await confirm(question)))
      throw new CommandProblem('You did not agree to run this command, so it did not run.')
    await memento.update(CONFIRMED_KEY, [...known, key].slice(-CONFIRMED_MAX))
  }
}

export const questionOf = (
  { server, healthUrl }: Pick<TestSettings, 'server' | 'healthUrl'>,
  command: TestCommand,
  capture: EvidenceCapture,
  projectKey: string,
): CommandQuestion => ({
  projectKey,
  name: visible(command.name),
  command: visible(command.command),
  folder: visible(command.folder ?? ''),
  server:
    server && healthUrl
      ? { command: visible(server.command), folder: visible(server.folder ?? ''), healthUrl: visible(healthUrl) }
      : null,
  sendsOutput: capture === 'extended',
})

/** Stands for a yes to exactly this. @param root Of the folder. Empty for one that is not there yet. */
export const agreementOf = (root: string, question: CommandQuestion, { runner, report }: TestCommand) =>
  createHash('sha256')
    .update(JSON.stringify([root, question, runner, report]))
    .digest('hex')

function commandWith({ commands }: TestSettings, name: string | undefined): TestCommand {
  if (commands.length === 0) {
    throw new CommandProblem('This project does not say how it is tested yet. Its owner or a lead can set that.')
  }
  const names = commands.map((one) => `"${one.name}"`).join(', ')
  if (name === undefined) {
    if (commands.length > 1) throw new CommandProblem(`This project has several test commands: ${names}. Name one.`)
    return commands[0]!
  }
  const found = commands.find((one) => one.name.toLowerCase() === name.trim().toLowerCase())
  if (!found) throw new CommandProblem(`There is no test command "${name}". There are: ${names}.`)
  return found
}
