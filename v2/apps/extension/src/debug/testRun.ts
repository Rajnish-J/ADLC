// One run of a test command of the project: starts it, reads its report, and collects what the browser and the servers
// said when a test failed. A run without a usable report is a problem and never a success.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, realpath, stat } from 'node:fs/promises'
import { join, posix, relative, resolve } from 'node:path'
import { staysInFolder, testsPassed, type TestCommand, type TestRunner, type TestSettings } from '@adlc/contracts'
import { RUNS_FOLDER } from '../mcp/hooks.js'
import type { WorkFolder } from '../runs/folder.js'
import type { CodeState, GitFiles } from '../runs/git.js'
import { ignoreRunsFolder } from '../runs/material.js'
import {
  CommandProblem,
  cleanEnv,
  fileFlags,
  isUnknownOnWindows,
  launchOf,
  reportFlags,
  type ReportPlace,
} from './command.js'
import { LogFiles, type CapturedLog } from './logs.js'
import { Output, start, untilEnd, type Ending } from './process.js'
import { countsOf, ProjectPaths, readReport, ReportProblem, type Counts, type ReportedTest } from '@adlc/core/reports'
import { isHealthy, ProjectServer } from './server.js'
import { readTrace, type BrowserEvent } from './trace.js'

const REPORT_MAX_BYTES = 50 * 1024 * 1024
const TESTS_MAX = 20_000
/** Traces are large, and the first failures say the most. */
const TRACES_MAX = 10
const FILES_MAX = 100

export interface TestTimes {
  /** How long the tests may take. */
  testsMs: number
  /** How long the server of the project may take to answer. */
  serverMs: number
}
export const TEST_TIMES: TestTimes = { testsMs: 15 * 60_000, serverMs: 90_000 }

export interface TestOutcome extends CodeState {
  id: string
  runner: TestRunner
  /** The name of the command in the settings. */
  name: string
  /** As it ran, without what was added for the report. */
  command: string
  tests: ReportedTest[]
  counts: Counts
  passed: boolean
  exitCode: number | null
  /** Why there are no results or why they cannot be trusted. Its message is for the person and the coding agent. */
  problem: string | null
  output: string
  logs: CapturedLog[]
  browser: BrowserEvent[]
  /** Whether the health address answered after the tests. Null when none is set, or when nothing failed. */
  isHealthy: boolean | null
  /** Only some of the test files were asked for. */
  isPartial: boolean
  /** What could not be collected. */
  notes: string[]
  startedAt: Date
  finishedAt: Date
}

export interface TestRunOptions {
  settings: TestSettings
  command: TestCommand
  /** Only these, from the folder of the project. All of them without any. */
  files?: readonly string[]
  signal: AbortSignal
  times?: Partial<TestTimes>
}

export interface TestPlace {
  folder: WorkFolder
  git: GitFiles
}

/** A path of the settings with only slashes and without steps that lead nowhere. */
const tidy = (path = '') =>
  path
    .split(/[\\/]/)
    .filter((part) => part && part !== '.')
    .join('/')

const minutes = (ms: number) =>
  ms < 60_000 ? `${Math.round(ms / 1000)} seconds` : `${Math.round(ms / 60_000)} minutes`

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'

const notFound = ({ command }: TestCommand) =>
  new CommandProblem(`${command.split(' ')[0]} was not found on this computer.`)

/** Runs the tests. Throws a CommandProblem when they cannot be started. */
export async function runTests(place: TestPlace, options: TestRunOptions): Promise<TestOutcome> {
  const { folder } = place
  const id = randomUUID()
  await ignoreRunsFolder(folder)
  // Git ignores it, and it is gone when the results are known: a trace holds more than may stay.
  const scratch = `${RUNS_FOLDER}/tests/${id}`
  const own = await folder.locate(scratch)
  await mkdir(own, { recursive: true })
  try {
    return await inScratch(place, options, id, own)
  } finally {
    await folder.remove(scratch).catch(() => {})
    await folder.removeIfEmpty(`${RUNS_FOLDER}/tests`)
  }
}

async function inScratch(
  { folder, git }: TestPlace,
  { settings, command, files = [], signal, times }: TestRunOptions,
  id: string,
  scratch: string,
): Promise<TestOutcome> {
  const { testsMs, serverMs } = { ...TEST_TIMES, ...times }
  const cwd = await folderOf(folder, command.folder)
  const report: ReportPlace = { file: join(scratch, 'report'), results: join(scratch, 'results') }
  if (command.report) report.file = await folder.locate(tidy(command.report))
  const { flags, env: more } = reportFlags(command.runner, report)
  const env = cleanEnv(process.env, more)
  const wanted = fileFlags(command.runner, await filesFrom(folder, files, tidy(command.folder)))
  if (process.platform === 'win32' && isUnknownOnWindows(command.command, cwd, env)) throw notFound(command)
  const launch = launchOf(command.command, [...flags, ...wanted], { folder: cwd, env })

  const earlier = await stampOf(report.file)
  const code = await git.state(join(scratch, 'git'))
  const { server, notes } = await serverFor(settings, folder, serverMs, signal)
  const output = new Output()
  const startedAt = new Date()
  let logFiles: LogFiles
  let how: Ending
  let exitCode: number | null
  let logs: CapturedLog[] = []
  let healthy: boolean | null = null
  let tests: ReportedTest[]
  let problem: string | null
  let finishedAt: Date
  try {
    logFiles = await LogFiles.watch(folder, settings.logFiles)
    const running = start(launch, { cwd, env, onText: (text) => output.add(text) })
    try {
      ;({ how, exitCode } = await untilEnd(running, { timeoutMs: testsMs, signal }))
    } catch (error) {
      throw isMissing(error) ? notFound(command) : new CommandProblem('The command could not be started.')
    }
    finishedAt = new Date()
    const paths = new ProjectPaths(folder.root, await realpath(folder.root))
    const read =
      how === 'ended'
        ? await readFrom(report.file, earlier, command.runner, paths)
        : { tests: [], problem: how === 'cancelled' ? 'The tests were stopped.' : tooLong(testsMs) }
    tests = fromProject(read.tests, folder.root, tidy(command.folder))
    problem = read.problem && how === 'ended' ? `${read.problem} ${endedWith(exitCode)}` : read.problem
    if (!problem) problem = doubtAbout(tests, exitCode)
    if ((problem || tests.some(({ status }) => status === 'failed')) && how !== 'cancelled') {
      logs = await logFiles.added()
      if (settings.healthUrl) healthy = await isHealthy(settings.healthUrl)
    }
  } finally {
    await server?.stop()
  }
  if (server && (problem || tests.some(({ status }) => status === 'failed'))) logs.unshift(server.log)
  const { events, problems } = await browserEvents(tests, report.results)
  const counts = countsOf(tests)
  return {
    id,
    ...code,
    runner: command.runner,
    name: command.name,
    command: command.command,
    tests,
    counts,
    passed: testsPassed({ ...counts, exitCode, problem }),
    exitCode,
    problem,
    output: output.text,
    logs: logs.filter(({ text }) => text.trim()),
    browser: events,
    isHealthy: healthy,
    isPartial: files.length > 0,
    notes: [...notes, ...problems],
    startedAt,
    finishedAt,
  }
}

const tooLong = (ms: number) => `The tests did not end within ${minutes(ms)} and were stopped.`
const endedWith = (exitCode: number | null) =>
  exitCode === null ? 'The command was ended from outside.' : `The command ended with exit code ${exitCode}.`

/** What the numbers alone do not show. */
function doubtAbout(tests: readonly ReportedTest[], exitCode: number | null): string | null {
  if (tests.length === 0) return `The report holds no tests. ${endedWith(exitCode)}`
  if (exitCode === 0 || tests.some(({ status }) => status === 'failed')) return null
  return `No test failed, but something else did. ${endedWith(exitCode)}`
}

async function folderOf(folder: WorkFolder, path: string | undefined): Promise<string> {
  const plain = tidy(path)
  const full = plain ? await folder.locate(plain) : folder.root
  const isFolder = await stat(full).then(
    (found) => found.isDirectory(),
    () => false,
  )
  if (!isFolder) throw new CommandProblem(`The folder ${plain} of the settings does not exist here.`)
  return full
}

/** The files as the runner takes them, from the folder it runs in. Only files that exist. */
async function filesFrom(folder: WorkFolder, files: readonly string[], from: string): Promise<string[]> {
  if (files.length > FILES_MAX) throw new CommandProblem(`Name at most ${FILES_MAX} files, or run all tests.`)
  const found: string[] = []
  for (const file of files) {
    const plain = tidy(file)
    // A test runner can hand them to a shell, for example npm does.
    const isOdd = !staysInFolder(file) || plain.startsWith('-') || /[`;|&<>"'%!\\\r\n\0*?]|\$[({]/.test(plain)
    const size = isOdd || !plain ? null : await folder.size(plain).catch(() => null)
    if (size === null) throw new CommandProblem(`${file} is not a test file of this folder.`)
    found.push(posix.relative(from, plain))
  }
  return found
}

/**
 * pytest and others name files from the folder they run in. This gives them from the folder of the project, in the error
 * as well.
 */
function fromProject(tests: ReportedTest[], root: string, from: string): ReportedTest[] {
  if (!from) return tests
  const known = new Map<string, string>()
  const full = (path: string) => {
    let found = known.get(path)
    if (found === undefined) {
      const below = `${from}/${path.replaceAll('\\', '/')}`
      found = !path.startsWith(`${from}/`) && staysInFolder(path) && existsSync(join(root, below)) ? below : path
      known.set(path, found)
    }
    return found
  }
  return tests.map((test) => ({
    ...test,
    file: test.file && full(test.file),
    stack: test.stack && test.stack.replace(/^([^\s:]+\.py)(?=:\d+: )/gm, full),
  }))
}

interface Stamp {
  changedAt: number
  size: number
}
async function stampOf(file: string): Promise<Stamp | null> {
  try {
    const { mtimeMs, size } = await stat(file)
    return { changedAt: mtimeMs, size }
  } catch {
    return null
  }
}

async function readFrom(file: string, earlier: Stamp | null, runner: TestRunner, paths: ProjectPaths) {
  const nothing = (problem: string) => ({ tests: [] as ReportedTest[], problem })
  const now = await stampOf(file)
  if (!now) return nothing('The command wrote no report.')
  // The report of the run before would look like the result of this one.
  if (earlier?.changedAt === now.changedAt && earlier.size === now.size)
    return nothing('The command wrote no new report.')
  if (now.size > REPORT_MAX_BYTES) return nothing('The report is too large to read.')
  try {
    const tests = readReport(runner, await readFile(file, 'utf8'), paths)
    return tests.length > TESTS_MAX ? nothing(`The report has more than ${TESTS_MAX} tests.`) : { tests, problem: null }
  } catch (error) {
    return nothing(`The report cannot be read: ${error instanceof ReportProblem ? error.message : 'it is not there'}.`)
  }
}

/** The server for the tests, when nothing answers yet. Tests that need none run without it, so it only leaves a note. */
async function serverFor(
  { server: wanted, healthUrl }: TestSettings,
  folder: WorkFolder,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<{ server: ProjectServer | null; notes: string[] }> {
  if (!wanted || !healthUrl || (await isHealthy(healthUrl, signal))) return { server: null, notes: [] }
  const server = new ProjectServer(wanted, await folderOf(folder, wanted.folder))
  const isReady = await server.isReady(healthUrl, timeoutMs, signal)
  return {
    server,
    notes: isReady || signal.aborted ? [] : [`The server of the project did not answer at ${healthUrl}.`],
  }
}

async function browserEvents(tests: readonly ReportedTest[], results: string) {
  const events: BrowserEvent[] = []
  const problems = new Set<string>()
  const traces = tests.flatMap((test) => test.traces)
  for (const trace of traces.slice(0, TRACES_MAX)) {
    // The report names it, and a report can name any file.
    const inside = relative(resolve(results), resolve(trace))
    if (!inside || !staysInFolder(inside)) continue
    const { events: found, problem } = await readTrace(trace)
    events.push(...found)
    if (problem) problems.add(problem)
  }
  if (traces.length > TRACES_MAX) problems.add(`Only the browsers of the first ${TRACES_MAX} failed tests were read.`)
  events.sort((a, b) => a.at.getTime() - b.at.getTime())
  return { events, problems: [...problems] }
}
