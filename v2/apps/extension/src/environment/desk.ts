// The environment of the project in this window: its description, the check, its services, and folders of their own for
// runs. Commands come from a file of the repository, so each one needs a trusted folder and a yes, and again after a
// change. Knows nothing about VS Code.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { CheckItem, EnvironmentDriver, EnvironmentStatus, RunningService, VariableValues } from '@adlc/contracts'
import { redactText } from '@adlc/core'
import {
  ENVIRONMENT_FILE,
  parseEnvironment,
  portsIn,
  proposeEnvironment,
  PROPOSAL_FILES,
  withPorts,
  type DescribedCommand,
  type EnvironmentDescription,
  type EnvironmentProposal,
  type ProjectFile,
} from '@adlc/core/environment'
import { z } from 'zod'
import { cleanEnv, CommandProblem, launchOf } from '../debug/command.js'
import { visible } from '../debug/desk.js'
import { Output, start, untilEnd } from '../debug/process.js'
import { secretValuesIn } from '../runs/evidence.js'
import { WorkFolder } from '../runs/folder.js'
import type { GitFiles } from '../runs/git.js'
import { deleteFolder, MadeFolderSchema, oldFolders, type MadeFolder } from '../runs/restore.js'
import { checkEnvironment } from './check.js'
import { fill, planFill, type FillPlan } from './fill.js'
import { isOwnEnvironment, makeOwn, planOwn, type OwnPlan } from './own.js'
import type { EnvironmentRecord, KnownProcess, Register } from './register.js'
import { ServiceGroup, type ServiceTimes } from './services.js'
import { LocalVariables } from './variables.js'

/** What the person agreed to, in this workspace. */
export const AGREED_KEY = 'adlc.agreedEnvironments'
/** The folders that were made for environments, on this computer. */
export const OWN_KEY = 'adlc.ownEnvironments'
const AGREED_MAX = 200
const COMMAND_MS = 30 * 60_000
/** How deep the files for a proposal are looked for. */
const DEPTH = 4
const FOLDERS_MAX = 2_000
const FILE_MAX_BYTES = 1024 * 1024
const LEFT_OUT = new Set(['node_modules', 'dist', 'build', 'out', 'vendor', 'target', 'coverage'])

/** One line of what the person is asked to agree to. */
export interface CommandToAgree {
  /** For example the name of the service. */
  what: string
  command: string
  /** From the folder of the repository. */
  folder: string
  isContainer: boolean
}

export interface EnvironmentQuestion {
  title: string
  commands: CommandToAgree[]
  /** What the commands get, as `NAME=text`. */
  env: string[]
  folder: string
}

export interface OwnQuestion extends OwnPlan {
  setup: CommandToAgree[]
  /** Services that cannot get another port, so they run in one environment at a time. */
  fixed: string[]
}
export type OwnAnswer = 'withFiles' | 'withoutFiles' | null

export interface Memento {
  get(key: string): unknown
  update(key: string, value: unknown): PromiseLike<void>
}

export interface EnvironmentDeps {
  /** Null without a trusted folder on this computer. */
  place: () => { folder: WorkFolder; git: GitFiles } | null
  register: Register
  /** The run that is at work in this window. */
  activeRun: () => { runId: string; projectKey: string } | null
  /** How services may be started: what the project allows, without containers when this computer does not. */
  drivers: () => Promise<readonly EnvironmentDriver[]>
  confirm: (question: EnvironmentQuestion) => Promise<boolean>
  confirmOwn: (question: OwnQuestion) => Promise<OwnAnswer>
  warn: (message: string) => void
  /** Of this workspace. */
  memento: Memento
  /** Of this computer. */
  globalState: Memento
  times?: Partial<ServiceTimes>
  containerProgram?: string
  env?: NodeJS.ProcessEnv
}

/** What the services of this window are doing. */
export interface EnvironmentState {
  id: string
  runId: string | null
  folderName: string
  isOwn: boolean
  status: EnvironmentStatus
  services: RunningService[]
  sharesDatabase: boolean
  startedAt: string
}

export interface LastCheck {
  items: CheckItem[]
  checkedAt: string
  folderName: string
}

interface Found {
  folder: WorkFolder
  git: GitFiles
  description: EnvironmentDescription
}

const problemItem = (name: string, detail: string, fix: string): CheckItem => ({
  kind: 'description',
  name,
  status: 'problem',
  detail,
  fix,
})

export class EnvironmentDesk {
  /** Of this window, also when only a run is at work in it. */
  private readonly windowId = randomUUID()
  private group: ServiceGroup | null = null
  private about: Pick<EnvironmentRecord, 'root' | 'repository' | 'databaseKeys' | 'isOwn' | 'startedAt'> | null = null
  private groupRun: { runId: string; projectKey: string } | null = null
  private sharesDatabase = false
  /** The yes to one question at a time. */
  private busy: Promise<unknown> | null = null
  /** Settles when the services that are being stopped are gone. */
  private lastStop: Promise<void> = Promise.resolve()
  private window: KnownProcess | null = null
  private lastRunChange: Promise<void> = Promise.resolve()
  private listeners: (() => void)[] = []
  private isDisposed = false
  lastCheck: LastCheck | null = null

  constructor(private readonly deps: EnvironmentDeps) {}

  onChange(listener: () => void): void {
    this.listeners.push(listener)
  }

  private changed(): void {
    for (const listener of this.listeners) listener()
  }

  get state(): EnvironmentState | null {
    if (!this.group || !this.about) return null
    return {
      id: this.group.id,
      runId: this.groupRun?.runId ?? null,
      folderName: basename(this.about.root),
      isOwn: this.about.isOwn,
      status: this.group.status,
      services: this.group.known,
      sharesDatabase: this.sharesDatabase,
      startedAt: this.about.startedAt,
    }
  }

  // The description.

  /** The open folder, or the repository around it when the description is there. */
  private async folders(): Promise<{ folder: WorkFolder; git: GitFiles }> {
    const place = this.deps.place()
    if (!place) throw new CommandProblem('Environments work only in a folder that you trust. Open one first.')
    if ((await place.folder.read(ENVIRONMENT_FILE).catch(() => null)) !== null) return place
    const root = (await place.git.place())?.root
    return root && root !== place.folder.root ? { folder: new WorkFolder(root), git: place.git.at(root) } : place
  }

  /** Null when the project has none. Its problems when it has mistakes. */
  private async read() {
    const { folder, git } = await this.folders()
    const text = await folder.read(ENVIRONMENT_FILE)
    if (text !== null) await keepVisible(folder)
    return { folder, git, parsed: text === null ? null : parseEnvironment(text) }
  }

  /** @throws CommandProblem when the project has none that can be used. */
  private async found(): Promise<Found> {
    const { folder, git, parsed } = await this.read()
    if (!parsed) {
      throw new CommandProblem(
        `This project does not describe its environment yet. "ADLC: Propose Environment" makes ${ENVIRONMENT_FILE}.`,
      )
    }
    if (!parsed.description) {
      const [first] = parsed.problems
      throw new CommandProblem(`${ENVIRONMENT_FILE} has a mistake in line ${first!.line}: ${first!.message}`)
    }
    return { folder, git, description: parsed.description }
  }

  /** The names of the described services. Empty without a description. */
  async serviceNames(): Promise<string[]> {
    const { parsed } = await this.read()
    return parsed?.description?.services.map(({ name }) => name) ?? []
  }

  /** Whether the project has a description, with or without mistakes. */
  async isDescribed(): Promise<boolean> {
    return (await this.read()).parsed !== null
  }

  /** A description made from the files of the project. */
  async propose(): Promise<EnvironmentProposal & { path: string; exists: boolean }> {
    const { folder } = await this.folders()
    const files = await projectFiles(folder)
    const containers = (await this.deps.drivers()).includes('container')
    const exists = (await folder.read(ENVIRONMENT_FILE)) !== null
    return { ...proposeEnvironment(files, { containers }), path: join(folder.root, ENVIRONMENT_FILE), exists }
  }

  async save(text: string): Promise<void> {
    const { folder } = await this.folders()
    await folder.write(ENVIRONMENT_FILE, text)
    await keepVisible(folder)
    this.changed()
  }

  // The check.

  /** Looks whether everything is there. Runs no command of the repository. */
  async check(): Promise<LastCheck> {
    const { folder, parsed } = await this.read()
    let items: CheckItem[]
    if (!parsed) {
      const fix = 'Run "ADLC: Propose Environment" in VS Code, read the file and save it.'
      items = [problemItem(ENVIRONMENT_FILE, 'This project does not describe its environment', fix)]
    } else if (!parsed.description) {
      items = parsed.problems.map(({ line, message }) =>
        problemItem(`${ENVIRONMENT_FILE}, line ${line}`, 'The description has a mistake', message),
      )
    } else {
      const services = this.about?.root === folder.root ? (this.group?.known ?? []) : []
      const { env } = this.deps
      const { computer } = this.deps.register
      items = await checkEnvironment(parsed.description, { folder, services, computer, ...(env ? { env } : {}) })
      const others = await this.othersWith(await this.databaseKeys(folder, parsed.description), folder.root)
      if (others.length > 0) {
        items.push({
          kind: 'service',
          name: 'Shared database',
          status: 'note',
          detail: `Another run or environment on this computer uses the same database (${nameList(others)})`,
          fix: 'Changes to the data and to the schema reach both. Let one of them finish first when that matters.',
        })
      }
    }
    // Nothing in them should be a secret. When something is, it goes no further.
    const secrets = await secretValuesIn(folder.root)
    const clean = (text: string | null) => text && (redactText(text, secrets) ?? '***')
    items = items.map((item) => ({ ...item, detail: clean(item.detail), fix: clean(item.fix) }))
    this.lastCheck = { items, checkedAt: new Date().toISOString(), folderName: basename(folder.root) }
    this.changed()
    return this.lastCheck
  }

  /** The variables that the last check did not find. */
  get missingVariables(): string[] {
    const items = this.lastCheck?.items ?? []
    return items.filter(({ kind, status }) => kind === 'variable' && status === 'missing').map(({ name }) => name)
  }

  /** Where stored values of the missing variables would go. Null when none of them is stored. */
  async planFill(stored: readonly string[]): Promise<FillPlan | null> {
    const { description, ...place } = await this.found()
    return planFill(place, description, this.missingVariables, stored)
  }

  /** Writes values that the person agreed to. Returns the names that were written. */
  fill(plan: FillPlan, values: VariableValues): Promise<string[]> {
    return this.alone(async () => (await fill(await this.found(), plan, values)).written)
  }

  private databaseKeys(folder: WorkFolder, description: EnvironmentDescription): Promise<string[]> {
    return LocalVariables.read(folder, description, this.deps.env).then((values) => values.databaseKeys(description))
  }

  /** Other windows of this computer that work with one of these databases now. */
  private async othersWith(keys: readonly string[], root: string): Promise<EnvironmentRecord[]> {
    if (keys.length === 0) return []
    const own = await this.ownWindow()
    return (await this.deps.register.live()).filter(
      (record) =>
        (record.window.pid !== own.pid || record.root !== root) &&
        record.databaseKeys.some((key) => keys.includes(key)),
    )
  }

  // Services.

  /** Starts the services and waits until they answer. The person is asked when a command is new or changed. */
  start(signal?: AbortSignal): Promise<EnvironmentState> {
    return this.alone(async () => {
      // Until then they count as running, although they are about to end.
      await this.lastStop.catch(() => {})
      if (this.group && this.group.status !== 'stopped' && this.group.status !== 'failed') return this.state!
      const { folder, git, description } = await this.found()
      if (description.services.length === 0) {
        throw new CommandProblem(`${ENVIRONMENT_FILE} describes no service, so there is nothing to start.`)
      }
      await this.checkDrivers(description)
      const commands = description.services.map(({ name, command, compose, folder: at }) => ({
        what: name,
        command: command ?? `docker compose -f ${compose!.file} up --detach --wait ${compose!.service}`,
        folder: at,
        isContainer: compose !== null,
      }))
      const env = description.services.flatMap(({ name, env: own }) =>
        Object.entries(own).map(([key, text]) => `${name}: ${key}=${text}`),
      )
      await this.agree(
        { title: 'Start the services of this project?', commands, env, folder: folder.root },
        description,
      )
      // A question can stay open for long.
      if (this.isDisposed || signal?.aborted || !this.deps.place()) throw new CommandProblem('Nothing was started.')
      const databaseKeys = await this.databaseKeys(folder, description)
      this.about = {
        root: folder.root,
        repository: await git.mainFolder(),
        databaseKeys,
        isOwn: await isOwnEnvironment(folder),
        startedAt: new Date().toISOString(),
      }
      this.groupRun = this.deps.activeRun()
      const { register, times, env: base, containerProgram } = this.deps
      const group: ServiceGroup = new ServiceGroup(description, {
        register,
        root: folder.root,
        ...(times ? { times } : {}),
        ...(base ? { env: base } : {}),
        ...(containerProgram ? { containerProgram } : {}),
        onChange: () => this.keep(group),
      })
      this.group = group
      await this.warnShared(databaseKeys, folder.root)
      await group.start(signal)
      return this.state!
    })
  }

  /** Stops what this window started. */
  stop(): Promise<void> {
    this.lastStop = this.group?.stop() ?? Promise.resolve()
    return this.lastStop
  }

  /** The last lines of a service, without secrets. Null when ADLC did not start it. */
  async logOf(name: string, maxLength = 20_000): Promise<string | null> {
    const text = this.group?.logOf(name) ?? null
    if (text === null || !this.about) return null
    const clean = redactText(text, await secretValuesIn(this.about.root)) ?? '[This output is not text]'
    if (clean.length <= maxLength) return clean
    const from = clean.length - maxLength
    // From the start of a line. Half a line can hide what it is about.
    return `[earlier lines left out]\n${clean.slice(clean.indexOf('\n', from) + 1)}`
  }

  /** Writes down what runs, so that it is found again after a crash. */
  private async keep(group: ServiceGroup): Promise<void> {
    if (group !== this.group || !this.about) return
    const services = group.started
    if (services.length === 0) await this.deps.register.remove(group.id)
    else {
      await this.deps.register.write({
        id: group.id,
        window: await this.ownWindow(),
        projectKey: this.groupRun?.projectKey ?? null,
        runId: this.groupRun?.runId ?? null,
        services,
        ...this.about,
      })
    }
    this.changed()
  }

  private async ownWindow(): Promise<KnownProcess> {
    this.window ??= {
      pid: process.pid,
      // Without an answer it is taken for one that is gone, and then its processes are only offered to be stopped.
      start: (await this.deps.register.computer.startOf(process.pid)) ?? 'unknown',
    }
    return this.window
  }

  private async checkDrivers({ services }: EnvironmentDescription): Promise<void> {
    const container = services.find(({ compose }) => compose !== null)
    if (!container || (await this.deps.drivers()).includes('container')) return
    throw new CommandProblem(
      `${container.name} is a container, and containers are switched off. A lead can allow them in the settings of ` +
        'the project, and you have to allow them on this computer in the setting "adlc.allowContainers".',
    )
  }

  // Commands of the project.

  /** Runs the described commands of one kind, one after the other. */
  runCommands(kind: 'setup' | 'seed', onText: (text: string) => void, signal: AbortSignal): Promise<void> {
    return this.alone(async () => {
      const { folder, description } = await this.found()
      const commands = description.commands[kind]
      if (commands.length === 0) throw new CommandProblem(`${ENVIRONMENT_FILE} has no commands under "${kind}".`)
      const title = kind === 'setup' ? 'Set up this project?' : 'Fill the database of this project?'
      const question = { title, commands: asQuestions(kind, commands), env: [], folder: folder.root }
      await this.agree(question, description)
      await this.runAll(commands, description, folder.root, onText, signal)
    })
  }

  private async runAll(
    commands: readonly DescribedCommand[],
    { env, services }: EnvironmentDescription,
    root: string,
    onText: (text: string) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const known = this.about?.root === root ? (this.group?.known ?? []) : []
    const ports = Object.fromEntries(
      services.flatMap(({ name, port }) => {
        const now = known.find((one) => one.name === name)?.port ?? port
        return now === null ? [] : [[name, now]]
      }),
    )
    const own = Object.fromEntries(Object.entries(env).map(([name, text]) => [name, withPorts(text, ports)]))
    const secrets = await secretValuesIn(root)
    for (const { command, folder } of commands) {
      if (signal.aborted) throw new CommandProblem('It was stopped.')
      const cwd = join(root, ...folder.split('/').filter(Boolean))
      const clean = cleanEnv(this.deps.env ?? process.env, own)
      const output = new Output()
      onText(`> ${command}\n`)
      let end: Awaited<ReturnType<typeof untilEnd>>
      try {
        const launch = launchOf(withPorts(command, ports), [], { folder: cwd, env: clean })
        const running = start(launch, { cwd, env: clean, onText: (text) => output.add(text) })
        end = await untilEnd(running, { timeoutMs: COMMAND_MS, signal })
      } catch (error) {
        if (error instanceof CommandProblem) throw error
        throw new CommandProblem(`"${command}" could not be started. Is its program installed?`)
      }
      // As a whole, so that a secret is not missed because it came in two parts.
      onText(redactText(output.text, secrets) ?? '[This output is not text]\n')
      if (end.how !== 'ended') throw new CommandProblem(`"${command}" was stopped.`)
      if (end.exitCode !== 0) throw new CommandProblem(`"${command}" ended with code ${end.exitCode ?? 'unknown'}.`)
    }
  }

  // Runs, and environments of their own.

  /** Call it when a run begins in this window, and with null when it is over. */
  runChanged(run: { runId: string; projectKey: string } | null): Promise<void> {
    // One after the other, so that a run that ends at once does not stay written down.
    this.lastRunChange = this.lastRunChange.then(() => this.keepRun(run)).catch(() => {})
    return this.lastRunChange
  }

  private async keepRun(run: { runId: string; projectKey: string } | null): Promise<void> {
    if (run === null) {
      await this.deps.register.remove(this.windowId)
      // What was started for the run goes with it. What a person started before it stays.
      if (this.groupRun) await this.stop()
      return
    }
    try {
      const { folder, git, parsed } = await this.read()
      const databaseKeys = parsed?.description ? await this.databaseKeys(folder, parsed.description) : []
      await this.deps.register.write({
        id: this.windowId,
        window: await this.ownWindow(),
        root: folder.root,
        repository: await git.mainFolder(),
        ...run,
        isOwn: await isOwnEnvironment(folder),
        databaseKeys,
        startedAt: new Date().toISOString(),
        services: [],
      })
      await this.warnShared(databaseKeys, folder.root)
    } catch {
      // Without it there is no warning about others. The run itself does not need it.
    }
  }

  private async warnShared(keys: readonly string[], root: string): Promise<void> {
    const others = await this.othersWith(keys, root)
    const isNew = others.length > 0 && !this.sharesDatabase
    this.sharesDatabase = others.length > 0
    if (!isNew) return
    this.deps.warn(
      `Another run or environment on this computer uses the same database (${nameList(others)}). ` +
        'Changes to the data and to the schema reach both.',
    )
    this.changed()
  }

  /** Whether a run is at work with this repository in another window, or in this one. */
  async isRepositoryBusy(): Promise<boolean> {
    const main = await this.deps.place()?.git.mainFolder()
    // Without a description there is nothing to give ports to.
    if (!main || !(await this.read()).parsed?.description) return false
    if (this.deps.activeRun()) return true
    // A folder that was made for an environment is what a second run should have.
    if (await isOwnEnvironment((await this.folders()).folder)) return false
    return (await this.deps.register.live()).some(({ repository, runId }) => runId !== null && repository === main)
  }

  /** Makes another folder with its own branch. Gives its path. Null when the person said no. */
  makeOwn(onText: (text: string) => void, signal: AbortSignal): Promise<string | null> {
    return this.alone(async () => {
      const { folder, git, description } = await this.found()
      const plan = await planOwn(git, folder, description)
      if (!plan) throw new CommandProblem('This needs a git repository with a commit. Make one first.')
      const setup = asQuestions('setup', description.commands.setup)
      const fixed = description.services
        .filter(({ name, port, command, env }) => {
          const texts = [command ?? '', ...Object.values(env)]
          return port !== null && !texts.some((text) => portsIn(text).includes(name))
        })
        .map(({ name }) => name)
      const answer = await this.deps.confirmOwn({ ...plan, setup, fixed })
      if (answer === null) return null
      const files = answer === 'withFiles' ? plan.envFiles : []
      const made = await makeOwn(git, folder, { ...plan, envFiles: files })
      if (!made) throw new CommandProblem(`Git could not make the folder ${plan.path}. Nothing was changed.`)
      await this.deps.globalState.update(OWN_KEY, [...this.ownFolders(), made])
      const { commands } = await descriptionIn(plan.path, description)
      // The commit can have other commands than the open folder. Those were not agreed to.
      const isSame = JSON.stringify(commands.setup) === JSON.stringify(description.commands.setup)
      if (!isSame) this.deps.warn('The setup commands of the last commit are others, so they did not run.')
      else {
        try {
          await this.runAll(commands.setup, description, plan.path, onText, signal)
        } catch (error) {
          if (!(error instanceof CommandProblem)) throw error
          this.deps.warn(`The new folder is there, and its setup is not complete. ${error.message}`)
        }
      }
      return plan.path
    })
  }

  /** The folders that were made here and are still there. */
  ownFolders(): MadeFolder[] {
    const stored = z.array(MadeFolderSchema).safeParse(this.deps.globalState.get(OWN_KEY)).data ?? []
    return stored.filter(({ path }) => existsSync(path))
  }

  /** Those of this repository, and whether something in them changed. */
  async ownFoldersHere(): Promise<{ made: MadeFolder; hasChanges: boolean }[]> {
    const git = this.deps.place()?.git
    const main = await git?.mainFolder()
    if (!git || !main) return []
    const here: MadeFolder[] = []
    for (const made of this.ownFolders()) if ((await git.at(made.path).mainFolder()) === main) here.push(made)
    // All of them, whatever their age.
    return (await oldFolders(git, here, Number.MAX_SAFE_INTEGER)).old
  }

  /** The commands that run before a folder is deleted. */
  async cleanupOf({ path }: MadeFolder): Promise<CommandToAgree[]> {
    return asQuestions('cleanup', (await descriptionIn(path, null))?.commands.cleanup ?? [])
  }

  /**
   * Deletes a folder that was made for an environment, with the copies of its files. Ask the person before.
   * @param agreed What `cleanupOf` gave.
   */
  deleteOwn(made: MadeFolder, agreed: readonly CommandToAgree[], onText: (text: string) => void): Promise<void> {
    return this.alone(async () => {
      const git = this.deps.place()?.git
      if (!git) throw new CommandProblem('Open the folder of the repository first.')
      const isOpen = (await this.deps.register.live()).some(({ root }) => root === made.path)
      if (isOpen || this.deps.place()?.folder.root === made.path) {
        throw new CommandProblem('A window still works in this folder. Close it, or stop its services first.')
      }
      const description = await descriptionIn(made.path, null)
      const cleanup = description?.commands.cleanup ?? []
      if (JSON.stringify(asQuestions('cleanup', cleanup)) !== JSON.stringify(agreed)) {
        throw new CommandProblem('The commands for cleaning up changed meanwhile. Try again.')
      }
      if (description) await this.runAll(cleanup, description, made.path, onText, new AbortController().signal)
      if (!(await deleteFolder(git, made))) {
        throw new CommandProblem(`${made.path} could not be deleted. Is it still open in another window?`)
      }
      await this.deps.globalState.update(
        OWN_KEY,
        this.ownFolders().filter(({ path }) => path !== made.path),
      )
      this.changed()
    })
  }

  // What a crash left.

  /** The ids of all environments on this computer that still run something, those of other windows too. */
  async stillRunning(): Promise<string[]> {
    const { register } = this.deps
    const all = [...(await register.live()), ...(await register.leftovers())]
    return all.filter(({ services }) => services.length > 0).map(({ id }) => id)
  }

  leftovers(): Promise<EnvironmentRecord[]> {
    return this.deps.register.leftovers()
  }

  /** What another window on this computer runs under this id. Null when there is no such window. */
  async inOtherWindow(id: string): Promise<EnvironmentRecord | null> {
    const records = await this.deps.register.live()
    return records.find((record) => record.id === id && record.services.length > 0) ?? null
  }

  /** False when something still runs. */
  async stopLeftover(record: EnvironmentRecord): Promise<boolean> {
    const { containerProgram, env, register } = this.deps
    const own = new ServiceGroup(parseEnvironment('version: 1').description!, {
      register,
      root: existsSync(record.root) ? record.root : process.cwd(),
      ...(env ? { env } : {}),
      ...(containerProgram ? { containerProgram } : {}),
      onChange: async () => {},
    })
    const isDone = await register.stop(record, own.stopContainer)
    this.changed()
    return isDone
  }

  /** The window closes: nothing that it started stays. */
  async dispose(): Promise<void> {
    this.isDisposed = true
    this.listeners = []
    await this.stop()
    await this.deps.register.remove(this.windowId).catch(() => {})
  }

  // Asking.

  private async alone<Result>(work: () => Promise<Result>): Promise<Result> {
    if (this.busy) throw new CommandProblem('ADLC is still busy with the environment. Wait until it is done.')
    const going = work()
    this.busy = going
    try {
      return await going
    } finally {
      this.busy = null
    }
  }

  /** Asks the person, unless they agreed to exactly this before. */
  private async agree(question: EnvironmentQuestion, { env }: EnvironmentDescription): Promise<void> {
    const { memento, confirm } = this.deps
    const all = { ...question, env: [...Object.entries(env).map(([name, text]) => `${name}=${text}`), ...question.env] }
    const shown: EnvironmentQuestion = {
      ...all,
      env: all.env.map(visible),
      folder: visible(all.folder),
      commands: all.commands.map((one) => ({ ...one, command: visible(one.command), folder: visible(one.folder) })),
    }
    const key = createHash('sha256').update(JSON.stringify(all)).digest('hex')
    const stored = memento.get(AGREED_KEY)
    const known = Array.isArray(stored) ? stored.filter((one): one is string => typeof one === 'string') : []
    if (known.includes(key)) return
    if (!(await confirm(shown))) throw new CommandProblem('You did not agree to these commands, so nothing ran.')
    await memento.update(AGREED_KEY, [...known, key].slice(-AGREED_MAX))
  }
}

const asQuestions = (what: string, commands: readonly DescribedCommand[]): CommandToAgree[] =>
  commands.map(({ command, folder }) => ({
    what,
    command: visible(command),
    folder: visible(folder),
    isContainer: false,
  }))

const nameList = (records: readonly EnvironmentRecord[]) =>
  [...new Set(records.map(({ root }) => `folder ${basename(root)}`))].slice(0, 3).join(', ')

async function descriptionIn<Other>(path: string, other: Other): Promise<EnvironmentDescription | Other> {
  const text = await new WorkFolder(path).read(ENVIRONMENT_FILE).catch(() => null)
  return (text === null ? null : parseEnvironment(text).description) ?? other
}

/** ADLC hides its folder from git. The description in it is for everybody, so git has to see that one. */
async function keepVisible(folder: WorkFolder): Promise<void> {
  const path = '.adlc/.gitignore'
  const rule = '!environment.yaml'
  const text = await folder.read(path).catch(() => null)
  if (text === null || text.split(/\r?\n/).includes(rule)) return
  if (/^\*\s*$/m.test(text)) await folder.write(path, `${text.trimEnd()}\n${rule}\n`)
}

/** The files that say what a project needs, a little below its folder. */
async function projectFiles(folder: WorkFolder): Promise<ProjectFile[]> {
  const files: ProjectFile[] = []
  let level = ['']
  let seen = 0
  for (let depth = 0; depth <= DEPTH && level.length > 0; depth++) {
    const below: string[] = []
    for (const at of level) {
      if (++seen > FOLDERS_MAX) return files
      const entries = await readdir(join(folder.root, at), { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        const path = at === '' ? entry.name : `${at}/${entry.name}`
        if (entry.isDirectory() && !entry.name.startsWith('.') && !LEFT_OUT.has(entry.name)) below.push(path)
        if (!entry.isFile() || !PROPOSAL_FILES.includes(entry.name)) continue
        // Of a long one, such as a lock file, only its place matters.
        const isLong = ((await folder.size(path)) ?? 0) > FILE_MAX_BYTES
        files.push({ path, content: isLong ? '' : ((await folder.read(path)) ?? '') })
      }
    }
    level = below
  }
  return files
}
