// Works on a benchmark: each try in a new folder of its own that opens in this window, one after the other. The platform
// keeps the queue, and this only looks what comes next. So it goes on where it was after a window closed, whatever it was
// doing. Knows nothing about VS Code.
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  BENCHMARK_PATCH_MAX,
  cutPatch,
  evidenceSettingsOf,
  testSettingsOf,
  withoutSecretFiles,
  type BenchmarkDetail,
  type BenchmarkTaskContent,
  type BenchmarkTry,
  type FinishBenchmarkTryInput,
  type PlatformEvent,
  type Run,
} from '@adlc/contracts'
import { redactText } from '@adlc/core'
import { z } from 'zod'
import { agreementOf, questionOf, visible } from '../debug/desk.js'
import { PlatformError, type PlatformClient } from '../platform/client.js'
import type { ConnectionState } from '../platform/connection.js'
import type { ActiveRunDeps } from '../runs/activeRun.js'
import { secretValuesIn } from '../runs/evidence.js'
import { NotHere, reasonOf, type RunManager } from '../runs/manager.js'
import type { CallPlatform } from '../runs/material.js'
import { ENDED } from '../runs/session.js'
import { runCommands, Stopped } from './commands.js'
import { removeFolder, Repository, RepositoryProblem } from './repository.js'

/** The folders that were made for tries, for every window. */
export const FOLDERS_KEY = 'adlc.benchmarkFolders'
const DAY_MS = 24 * 60 * 60_000
/** A folder of a try that nobody went on with. */
const FORGOTTEN_MS = 30 * DAY_MS

const EntrySchema = z.object({
  path: z.string(),
  /** The repository that the tasks come from. It is only here, because an agent must not find it. */
  source: z.string(),
  projectKey: z.string(),
  benchmarkId: z.uuid(),
  tryId: z.uuid(),
  /** The test commands of the project that the person agreed to for this folder. */
  agreed: z.array(z.string()),
  madeAt: z.iso.datetime(),
  /** The commands that make the folder ready have run. */
  isPrepared: z.boolean(),
  isOver: z.boolean(),
})
type Entry = z.infer<typeof EntrySchema>
type Task = BenchmarkDetail['benchmark']['tasks'][number]

export type BenchmarkClient = Pick<
  PlatformClient,
  'benchmark' | 'setBenchmark' | 'startTry' | 'finishTry' | 'skipTry' | 'projects' | 'run'
>

/** What the person agrees to before the first try. */
export interface BenchmarkQuestion {
  name: string
  /** How many runs are still to come, and how many there are. */
  left: number
  all: number
  setups: string[]
  /** Everything that runs without another question. */
  commands: string[]
  /** Where the folders are made. */
  folder: string
}

export interface BenchmarkProgress {
  name: string
  /** The try of this window, counted from 1. */
  at: number
  all: number
  setup: string
  isStopped: boolean
}

export interface BenchmarkUi {
  askToRun(question: BenchmarkQuestion): Promise<boolean>
  askToSkip(name: string): Promise<boolean>
  /** Runs it with a notice in which the person can stop it. */
  whileShowing<T>(title: string, work: (signal: AbortSignal) => Promise<T>): Promise<T>
  openFolder(path: string, where: 'new' | 'same'): Promise<void>
  /** Null when this window is not one of a try. */
  showProgress(progress: BenchmarkProgress | null): void
  offerResults(message: string, benchmark: { projectKey: string; id: string }): void
  /** What the commands printed. */
  showOutput(title: string, output: string): void
  inform(message: string): void
  warn(message: string): void
}

export interface BenchmarkDeps {
  call: CallPlatform<BenchmarkClient>
  runs: Pick<RunManager, 'resumed' | 'take' | 'leave'>
  ui: BenchmarkUi
  /** Null without a trusted folder on this computer. */
  place: () => Pick<ActiveRunDeps, 'folder' | 'git'> | null
  /** The open folder, trusted or not. */
  root: () => string | null
  gitPath: () => Promise<string | null>
  /** Of this computer, not of a workspace. */
  memento: { get(key: string): unknown; update(key: string, value: unknown): PromiseLike<void> }
  state: () => ConnectionState
  /** Where the folders of tries are made. */
  home: string
  commandMs?: number
}

const isOver = ({ status }: Pick<BenchmarkTry, 'status'>) => status !== 'waiting' && status !== 'running'

export class BenchmarkRunner {
  /** One look after the other. */
  private last: Promise<unknown> = Promise.resolve()
  private isLookQueued = false
  /** Something went wrong, and the person knows. Trying again by itself would only say so again. */
  private isHalted = false
  /** The results were offered. */
  private isTold = false
  private isDisposed = false
  private readonly closing = new AbortController()

  constructor(private readonly deps: BenchmarkDeps) {}

  /** The test commands that this folder has a yes for. */
  get agreed(): readonly string[] {
    return this.entry()?.agreed ?? []
  }

  /** The benchmark whose try this window works on. */
  get benchmark(): { projectKey: string; id: string } | null {
    const entry = this.entry()
    return entry && { projectKey: entry.projectKey, id: entry.benchmarkId }
  }

  /** Call it whenever the connection changes. */
  update({ status }: ConnectionState): void {
    if (status !== 'connected') return
    void this.look()
    void this.cleanUp().catch(() => {})
  }

  onEvent(event: PlatformEvent): void {
    const entry = this.entry()
    if (!entry) return
    const isMine = event.type === 'benchmark.changed' && event.benchmarkId === entry.benchmarkId
    if (event.type === 'ready' || isMine) void this.look()
  }

  /** What was started ends, and is done again by the next window. */
  async dispose(): Promise<void> {
    this.isDisposed = true
    this.closing.abort()
    await this.last
  }

  /** Runs a benchmark, or goes on with it. The person sees first what will happen. */
  async run(projectKey: string, id: string): Promise<void> {
    await this.tell(async () => {
      this.signedIn()
      const { call, ui } = this.deps
      const entry = this.entry()
      if (entry) {
        if (entry.benchmarkId !== id) {
          throw new NotHere('This window belongs to another benchmark. Open the folder of your project first.')
        }
        await this.goOnHere(entry)
        return
      }
      const place = await this.deps.place()?.git.place()
      if (!place) throw new NotHere('Open the repository of the project first, in a folder that you trust.')
      const source = new Repository(place.root, this.deps.gitPath)
      const detail = await call((client) => client.benchmark(projectKey, id))
      const { benchmark, tries, setups } = detail
      if (benchmark.status === 'finished') {
        return ui.offerResults(`${benchmark.name} is over.`, { projectKey, id })
      }
      const atWork = tries.find(({ status }) => status === 'running')
      const next = atWork ?? tries.find(({ status }) => status === 'waiting')
      if (!next) throw new NotHere('No try is left.')
      if (atWork && !this.folderOf(atWork.id)) {
        throw new NotHere(
          'A try of this benchmark is at work in a folder that this computer does not have. Go on there, or skip the ' +
            'try on the page of the benchmark.',
        )
      }
      await this.check(source, benchmark.tasks)
      const { commands, agreed } = await this.commandsOf(projectKey, benchmark.tasks)
      const question: BenchmarkQuestion = {
        name: visible(benchmark.name),
        left: tries.filter((one) => !isOver(one)).length,
        all: tries.length,
        setups: setups.map(({ label }) => visible(label)),
        commands: commands.map(visible),
        folder: this.deps.home,
      }
      if (!(await ui.askToRun(question))) return
      const started = await call((client) => client.setBenchmark(projectKey, id, 'start'))
      await this.open(started, next, { source: source.root, projectKey, agreed }, 'new')
    })
  }

  /** Lets the try that is at work come to its end, and starts no other. */
  async stop(): Promise<void> {
    await this.tell(async () => {
      const entry = this.mine()
      const { call, ui } = this.deps
      await call((client) => client.setBenchmark(entry.projectKey, entry.benchmarkId, 'stop'))
      ui.inform('The benchmark stops. A try that is at work still comes to its end.')
      void this.look()
    })
  }

  /** Leaves out the try of this window. */
  async skip(): Promise<void> {
    await this.tell(async () => {
      const entry = this.mine()
      const { call, ui } = this.deps
      const { benchmark, tries } = await call((client) => client.benchmark(entry.projectKey, entry.benchmarkId))
      const mine = tries.find(({ id }) => id === entry.tryId)
      if (!mine || isOver(mine)) throw new NotHere('This try is over already.')
      if (!(await ui.askToSkip(benchmark.name))) return
      await call((client) => client.skipTry(entry.projectKey, { id: entry.benchmarkId, tryId: entry.tryId }))
      this.isHalted = false
      void this.look()
    })
  }

  /** Does what comes next, when this window is one of a try. */
  async look(): Promise<void> {
    if (this.isLookQueued || this.isHalted || this.isDisposed) return
    this.isLookQueued = true
    const turn = this.last.then(async () => {
      this.isLookQueued = false
      // The one before it may have said what is wrong.
      if (this.isHalted) return
      try {
        await this.work()
      } catch (error) {
        if (this.isDisposed || (error instanceof PlatformError && error.failure !== 'unexpected')) return
        this.isHalted = true
        this.deps.ui.warn(this.reasonFor(error))
      }
    })
    this.last = turn
    await turn
  }

  private async work(): Promise<void> {
    const { call, runs, place, state } = this.deps
    const entry = this.entry()
    const here = place()
    // A folder that is not trusted yet: VS Code asks the person now.
    if (!entry || !here || state().status !== 'connected') return
    const { projectKey, benchmarkId, tryId } = entry
    const detail = await call((client) => client.benchmark(projectKey, benchmarkId))
    this.show(detail, entry)
    const active = await runs.resumed()
    const mine = detail.tries.find(({ id }) => id === tryId)
    if (!mine || isOver(mine)) {
      if (active) await runs.leave()
      return this.goOn(detail, entry)
    }
    // It is looked at again when that is over.
    if (active) return
    const task = detail.benchmark.tasks.find(({ id }) => id === mine.taskId)!

    if (mine.runId === null) {
      if (detail.benchmark.status !== 'running') return
      if (!entry.isPrepared) await this.prepare(entry, task)
      const start = async (clientId: string) => {
        const started = await call((client) => client.startTry(projectKey, { id: benchmarkId, tryId, clientId }))
        return started.run
      }
      return runs.take(projectKey, start)
    }
    const { run } = await call((client) => client.run(projectKey, mine.runId!))
    if (!ENDED.has(run.status)) return runs.take(projectKey, async () => run)
    const input = await this.resultOf(run, task, entry, detail.benchmark.withJudge)
    const id = { id: benchmarkId, tryId }
    await this.goOn(await call((client) => client.finishTry(projectKey, { ...id, ...input })), entry)
  }

  /** Installs what the task needs. When that fails here, it fails in every try, so the benchmark stops. */
  private async prepare(entry: Entry, { prepare }: BenchmarkTaskContent): Promise<void> {
    const { ui, call } = this.deps
    if (prepare.length > 0) {
      const result = await this.commands('Making the folder of this try ready', prepare, entry.path)
      if (result.outcome !== 'passed') {
        await call((client) => client.setBenchmark(entry.projectKey, entry.benchmarkId, 'stop'))
        ui.showOutput('What the commands said', result.output)
        throw new NotHere(`The folder could not be made ready, so the benchmark stopped. ${result.reason}`)
      }
    }
    await this.change(entry.path, { isPrepared: true })
  }

  /** The checks of the task say how it went. They use the tests of the solution, whatever the agent did to its own. */
  private async resultOf(
    run: Run,
    task: Task,
    { path, source }: Entry,
    withJudge: boolean,
  ): Promise<FinishBenchmarkTryInput> {
    if (run.status !== 'completed') return {}
    const { folder } = this.deps.place()!
    // Before the tests of the solution are there.
    const patch = withJudge ? await this.patchOf(path, await this.sourceOf(source).treeOf(task.startCommit)) : null
    const more = patch ? { patch } : {}
    try {
      await this.sourceOf(source).putFiles(task.solutionCommit, task.testFiles, folder)
    } catch (error) {
      if (error instanceof RepositoryProblem) {
        return { checks: { outcome: 'broken', reason: error.message }, ...more }
      }
      // The run put something else in the way, such as a link that leads out of the folder.
      return {
        checks: { outcome: 'failed', reason: 'The tests of the task could not be put into the folder.' },
        ...more,
      }
    }
    const { outcome, reason } = await this.commands('Checking the result of this try', task.commands, path)
    return { checks: { outcome, reason }, ...more }
  }

  /** What the run changed, without secrets. Null when that is not known. */
  private async patchOf(path: string, start: string): Promise<string | null> {
    const git = this.deps.place()!.git.at(path)
    const scratch = await mkdtemp(join(tmpdir(), 'adlc-patch-'))
    try {
      const now = (await git.state(scratch)).treeHash
      const patch = now && (await git.patchBetween(scratch, start, now))
      const clean = patch && redactText(withoutSecretFiles(patch), await secretValuesIn(path))
      return clean ? cutPatch(clean, BENCHMARK_PATCH_MAX).patch : null
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  }

  /** After a try: the next one, or the end. */
  private async goOn(detail: BenchmarkDetail, entry: Entry): Promise<void> {
    const { ui } = this.deps
    const { benchmark, tries } = detail
    await this.change(entry.path, { isOver: true })
    this.show(detail, entry)
    const about = { projectKey: entry.projectKey, id: entry.benchmarkId }
    if (benchmark.status === 'finished') {
      if (!this.isTold) ui.offerResults(`${benchmark.name} is over. All ${tries.length} tries are done.`, about)
      this.isTold = true
      return
    }
    const next = tries.find(({ status }) => status === 'waiting')
    // Another one is at work, in another folder.
    if (benchmark.status !== 'running' || !next || tries.some(({ status }) => status === 'running')) return
    await this.open(detail, next, entry, 'same')
  }

  /** Makes the folder of a try and opens it. The window that opens there goes on. */
  private async open(
    { benchmark, tries }: BenchmarkDetail,
    next: BenchmarkTry,
    { source, projectKey, agreed }: Pick<Entry, 'source' | 'projectKey' | 'agreed'>,
    where: 'new' | 'same',
  ): Promise<void> {
    const { ui, home } = this.deps
    const known = this.folderOf(next.id)
    let path = known?.path
    if (!path) {
      // A name that no agent remembers from another try, and that does not say what it is.
      path = join(home, `work-${randomBytes(4).toString('hex')}`)
      const made = path
      const task = benchmark.tasks.find(({ id }) => id === next.taskId)!
      const number = tries.findIndex(({ id }) => id === next.id) + 1
      await ui.whileShowing(`Making the folder of try ${number} of ${tries.length}`, () =>
        this.sourceOf(source).makeFolder(task.startCommit, made),
      )
      const entry: Entry = {
        path,
        source,
        projectKey,
        benchmarkId: benchmark.id,
        tryId: next.id,
        agreed: [...agreed],
        madeAt: new Date().toISOString(),
        isPrepared: false,
        isOver: false,
      }
      await this.keep([...this.entries(), entry])
    } else await this.change(path, { agreed: [...agreed] })
    await ui.openFolder(path, where)
  }

  private async goOnHere(entry: Entry): Promise<void> {
    const { call, ui } = this.deps
    const { benchmark } = await call((client) => client.benchmark(entry.projectKey, entry.benchmarkId))
    this.isHalted = false
    this.isTold = false
    if (benchmark.status !== 'running' && benchmark.status !== 'finished') {
      await call((client) => client.setBenchmark(entry.projectKey, entry.benchmarkId, 'start'))
      ui.inform(`${benchmark.name} goes on.`)
    }
    void this.look()
  }

  /** Says which tasks cannot be tried here, before anything starts. */
  private async check(source: Repository, tasks: readonly Task[]): Promise<void> {
    const wanted = [...new Set(tasks.flatMap(({ startCommit, solutionCommit }) => [startCommit, solutionCommit]))]
    const missing = await source.missing(wanted)
    const without = tasks.filter((task) => missing.includes(task.startCommit) || missing.includes(task.solutionCommit))
    if (without.length === 0) return
    const names = without.map(({ title }) => `"${title}"`).join(', ')
    throw new NotHere(
      `This repository does not have the commits of ${names}. Is it the one of the project? If it is, fetch them first.`,
    )
  }

  /** All commands that the tries will run, and what stands for a yes to those of the project. */
  private async commandsOf(projectKey: string, tasks: readonly Task[]) {
    const { projects } = await this.deps.call((client) => client.projects())
    const settings = projects.find(({ project }) => project.key === projectKey)?.project.settings ?? {}
    const tests = testSettingsOf(settings)
    const capture = evidenceSettingsOf(settings).evidenceCapture
    const agreed = tests.commands.map((command) =>
      agreementOf('', questionOf(tests, command, capture, projectKey), command),
    )
    const commands = [
      ...tasks.flatMap((task) => [...task.prepare, ...task.commands]),
      ...tests.commands.map(({ command }) => command),
      ...(tests.server && tests.commands.length > 0 ? [tests.server.command] : []),
    ]
    return { commands: [...new Set(commands)], agreed }
  }

  private async commands(title: string, commands: readonly string[], path: string) {
    const { ui, commandMs } = this.deps
    try {
      return await ui.whileShowing(title, (signal) =>
        runCommands(commands, path, {
          signal: AbortSignal.any([signal, this.closing.signal]),
          ...(commandMs ? { timeoutMs: commandMs } : {}),
        }),
      )
    } catch (error) {
      if (error instanceof Stopped) throw new NotHere('Stopped. Use "Run or Continue Benchmark" to do it again.')
      throw error
    }
  }

  // The folders

  private entries(): Entry[] {
    const stored = this.deps.memento.get(FOLDERS_KEY)
    // One that is broken must not take the others with it.
    return Array.isArray(stored) ? stored.flatMap((one) => EntrySchema.safeParse(one).data ?? []) : []
  }

  private async keep(entries: Entry[]): Promise<void> {
    await this.deps.memento.update(FOLDERS_KEY, entries.length > 0 ? entries : undefined)
  }

  private async change(path: string, values: Partial<Entry>): Promise<void> {
    await this.keep(this.entries().map((entry) => (entry.path === path ? { ...entry, ...values } : entry)))
  }

  /** That of this window. */
  private entry(): Entry | null {
    const root = this.deps.root()
    return (root && this.entries().find(({ path }) => resolve(path) === resolve(root))) || null
  }

  private folderOf(tryId: string): Entry | undefined {
    return this.entries().find((entry) => entry.tryId === tryId && existsSync(entry.path))
  }

  /** Deletes the folders of tries that are over. Their runs are on the platform. */
  private async cleanUp(): Promise<void> {
    const mine = this.entry()
    const now = Date.now()
    for (const entry of this.entries()) {
      if (entry.path === mine?.path) continue
      const age = now - Date.parse(entry.madeAt)
      const isNext = mine?.benchmarkId === entry.benchmarkId || age > DAY_MS
      if (existsSync(entry.path) && !(entry.isOver && isNext) && age < FORGOTTEN_MS) continue
      // Never anything but what was made here.
      if (resolve(entry.path, '..') !== resolve(this.deps.home) || !(await removeFolder(entry.path))) continue
      await this.keep(this.entries().filter(({ path }) => path !== entry.path))
    }
  }

  // The person

  private show(detail: BenchmarkDetail, entry: Entry): void {
    this.deps.ui.showProgress(this.progressOf(detail, entry))
  }

  private progressOf({ benchmark, tries, setups }: BenchmarkDetail, { tryId }: Entry): BenchmarkProgress {
    const at = tries.findIndex(({ id }) => id === tryId)
    return {
      name: benchmark.name,
      at: at + 1,
      all: tries.length,
      setup: setups.find(({ id }) => id === tries[at]?.setupId)?.label ?? '',
      isStopped: benchmark.status !== 'running',
    }
  }

  private sourceOf(root: string): Repository {
    return new Repository(root, this.deps.gitPath)
  }

  private signedIn(): void {
    if (this.deps.state().status !== 'connected') throw new NotHere('Sign in to ADLC first.')
  }

  private mine(): Entry {
    this.signedIn()
    const entry = this.entry()
    if (!entry) throw new NotHere('No benchmark is going on in this window.')
    return entry
  }

  private reasonFor(error: unknown): string {
    return error instanceof RepositoryProblem ? error.message : reasonOf(error)
  }

  private async tell(work: () => Promise<void>): Promise<void> {
    try {
      await work()
    } catch (error) {
      this.deps.ui.warn(this.reasonFor(error))
    }
  }
}
