// The environment of the project in VS Code: the commands, the questions before something runs, the view and the status
// bar.
import { basename } from 'node:path'
import { actorFor, can, environmentSettingsOf, type EnvironmentDriver, type ThisComputer } from '@adlc/contracts'
import { ENVIRONMENT_FILE } from '@adlc/core/environment'
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import { COMMANDS } from '../commands.js'
import { CommandProblem } from '../debug/command.js'
import { projectKeyOf } from '../discovery/sync.js'
import { PlatformError } from '../platform/client.js'
import type { PlatformAccess } from '../signIn.js'
import {
  EnvironmentDesk,
  type CommandToAgree,
  type EnvironmentDeps,
  type EnvironmentQuestion,
  type OwnAnswer,
  type OwnQuestion,
} from './desk.js'
import { Register, type EnvironmentRecord } from './register.js'
import { EnvironmentReporter } from './reporter.js'
import { checkSummary, ENVIRONMENT_VIEW_ID, EnvironmentTree, showEnvironment, type EnvironmentNode } from './view.js'

/** Decides whether the view offers to start or to stop. */
export const SERVICES_CONTEXT = 'adlc.servicesRun'

/** The project of the last run in this folder. */
const PROJECT_KEY = 'adlc.environmentProject'

const RUN = 'Run'
const SAVE = 'Save'
const SEE = 'See the check'
const USE_STORED = 'Use the stored values'
const WRITE = 'Write them'
const SEE_LOG = 'See the log'
const STOP = 'Stop them'
const LEAVE = 'Leave them'
const DELETE = 'Delete'
const MAKE = 'Make the folder'
const WITH_FILES = 'Make it and copy the files'
const WITHOUT_FILES = 'Make it without them'
const OWN = 'Make a folder of its own'
const HERE = 'Start here'
const CHECK = 'Check'

const { window } = vscode

const whereOf = (folder: string) => (folder ? `in the folder ${folder}` : 'in the folder of the project')
const listed = (commands: readonly CommandToAgree[], withNames: boolean) =>
  commands
    .map(({ what, command, folder }) => `${withNames ? `${what}, ` : ''}${whereOf(folder)}:\n  ${command}`)
    .join('\n\n')

export async function confirmCommands({ title, commands, env, folder }: EnvironmentQuestion): Promise<boolean> {
  const detail = [
    listed(commands, true),
    env.length > 0 && `With these variables:\n${env.map((line) => `  ${line}`).join('\n')}`,
    commands.some(({ isContainer }) => isContainer) &&
      'Containers are started with Docker Compose. What they may do is in the compose file.',
    `They run with your rights in ${folder}. They come from ${ENVIRONMENT_FILE}, a file of this repository. You are ` +
      'asked again when any of this changes.',
  ]
  const options = { modal: true, detail: detail.filter(Boolean).join('\n\n') }
  return (await window.showWarningMessage(title, options, RUN)) === RUN
}

async function confirmOwn(question: OwnQuestion): Promise<OwnAnswer> {
  const { path, branch, envFiles, unsafeFiles, setup, fixed } = question
  const hasFiles = envFiles.length > 0
  const detail = [
    `${path}\nIt has the last commit, on the new branch ${branch}. What you did not commit is not there. Your open ` +
      'folder stays as it is.',
    hasFiles &&
      `These files set variables and are not in git: ${envFiles.join(', ')}. ${PLATFORM_NAME} can copy them there. ` +
        'The copies stay on this computer and are deleted with the folder.',
    unsafeFiles.length > 0 &&
      `Not copied, because git does not ignore them and they could be committed: ${unsafeFiles.join(', ')}.`,
    setup.length > 0 && `These commands of ${ENVIRONMENT_FILE} run there, with your rights:\n\n${listed(setup, false)}`,
    'The database is the same one, unless you change its address in the new folder.',
    fixed.length > 0 && `Cannot run in two folders at once, because they are not told their port: ${fixed.join(', ')}.`,
  ]
  const options = { modal: true, detail: detail.filter(Boolean).join('\n\n') }
  const answers = hasFiles ? [WITH_FILES, WITHOUT_FILES] : [MAKE]
  const answer = await window.showInformationMessage('Make an environment of its own?', options, ...answers)
  if (answer === WITH_FILES) return 'withFiles'
  return answer === WITHOUT_FILES || answer === MAKE ? 'withoutFiles' : null
}

export interface EnvironmentAccess
  extends Pick<PlatformAccess, 'connection'>, Pick<EnvironmentDeps, 'place' | 'activeRun'> {
  storage: string
  computer: () => ThisComputer
  /** The id of this window. */
  clientId: () => string
  memento: vscode.Memento
  globalState: vscode.Memento
}

export interface Environment {
  desk: EnvironmentDesk
  reporter: EnvironmentReporter
  /** Call it when a run begins in this window, and with null when it is over. */
  runChanged: (run: { runId: string; projectKey: string } | null) => Promise<void>
  /** False when the person wants the next run in another folder, or not at all. */
  canStartHere: () => Promise<boolean>
  /** Checks or stops an environment for a link of the web app. Any page can have such a link, so the person is asked. */
  openLink: (parameters: URLSearchParams) => Promise<void>
  disposables: vscode.Disposable[]
}

/** Shows a problem, and says nothing more about one that nobody expected. */
async function tell(work: () => Promise<unknown>): Promise<void> {
  try {
    await work()
  } catch (error) {
    const isKnown = error instanceof CommandProblem
    void window.showWarningMessage(isKnown ? error.message : 'Something went wrong with the environment. Try again.')
  }
}

/** With a notice in which the person can stop it. */
const withNotice = <Result>(title: string, work: (signal: AbortSignal) => Promise<Result>) =>
  window.withProgress(
    { location: vscode.ProgressLocation.Notification, title, cancellable: true },
    async (_progress, token) => {
      const stop = new AbortController()
      const subscription = token.onCancellationRequested(() => stop.abort())
      try {
        return await work(stop.signal)
      } finally {
        subscription.dispose()
      }
    },
  )

export function registerEnvironment(access: EnvironmentAccess): Environment {
  const { connection, storage, place, activeRun } = access

  /** Containers need a yes of the project and one of this computer. The question about the command comes on top. */
  const drivers = async (): Promise<readonly EnvironmentDriver[]> => {
    if (!vscode.workspace.getConfiguration('adlc').get<boolean>('allowContainers', false)) return ['process']
    const { projects } = await connection.call((client) => client.projects()).catch(() => ({ projects: [] }))
    const run = activeRun()
    // Without a run nobody said which project this folder belongs to. Then all of them have to allow it.
    const those = run ? projects.filter(({ project }) => project.key === run.projectKey) : projects
    const allowed = those.map(({ project }) => environmentSettingsOf(project.settings).drivers)
    return allowed.length > 0 && allowed.every((one) => one.includes('container'))
      ? ['process', 'container']
      : ['process']
  }

  const desk = new EnvironmentDesk({
    place,
    activeRun,
    register: new Register(storage),
    drivers,
    confirm: confirmCommands,
    confirmOwn,
    warn: (message) => void window.showWarningMessage(message),
    memento: access.memento,
    globalState: access.globalState,
  })
  /** The one that somebody chose for this folder, that of its last run, or the only one there is. */
  const project = async (): Promise<string | null> => {
    const folder = vscode.workspace.workspaceFolders?.find(({ uri }) => uri.scheme === 'file')
    const known =
      access.memento.get<string>(PROJECT_KEY) ?? (folder && access.memento.get<string>(projectKeyOf(folder)))
    const { projects } = await connection.call((client) => client.projects())
    const keys = projects.map(({ project }) => project.key)
    if (known && keys.includes(known)) return known
    return keys.length === 1 ? keys[0]! : null
  }
  const reporter = new EnvironmentReporter({
    call: connection.call.bind(connection),
    desk,
    computer: access.computer,
    clientId: access.clientId,
    activeRun,
    project,
  })
  const tree = new EnvironmentTree(desk)
  const item = window.createStatusBarItem('adlc.environment', vscode.StatusBarAlignment.Left)
  item.name = `${PLATFORM_NAME} environment`
  let output: vscode.OutputChannel | null = null
  const channel = () => (output ??= window.createOutputChannel(`${PLATFORM_NAME} Environment`))
  desk.onChange(() => {
    tree.refresh()
    showEnvironment(item, desk)
    const status = desk.state?.status
    void vscode.commands.executeCommand('setContext', SERVICES_CONTEXT, status === 'running' || status === 'starting')
  })

  const showLog = async (named?: string) => {
    const services = desk.state?.services ?? []
    if (services.length === 0) throw new CommandProblem('No service was started in this window.')
    const name =
      named ??
      (services.length === 1
        ? services[0]!.name
        : (
            await window.showQuickPick(
              services.map((one) => ({ label: one.name, description: one.status })),
              { placeHolder: 'The log of which service?' },
            )
          )?.label)
    if (!name) return
    const text = await desk.logOf(name)
    if (text === null) throw new CommandProblem(`${name} was not started by ${PLATFORM_NAME}, so its log is not here.`)
    const shown = channel()
    shown.clear()
    shown.append(text || `${name} has written nothing yet.\n`)
    shown.show()
  }

  /** The missing variables that the project has a value for. Null without one, and when that cannot be asked now. */
  const storedForMissing = async () => {
    const missing = desk.missingVariables
    if (missing.length === 0) return null
    try {
      const key = await project()
      if (key === null) return null
      const [{ user }, { projects }, { variables }] = await connection.call((client) =>
        Promise.all([client.me(), client.projects(), client.storedVariables(key)]),
      )
      const role = projects.find(({ project: one }) => one.key === key)?.role ?? null
      if (!can(actorFor(user, role), 'environment.use_values')) return null
      const names = variables.map(({ name }) => name).filter((name) => missing.includes(name))
      return names.length > 0 ? { key, names } : null
    } catch {
      // The check is about this computer and works without the platform.
      return null
    }
  }

  const useStored = async ({ key, names }: { key: string; names: string[] }) => {
    const plan = await desk.planFill(names)
    if (!plan) throw new CommandProblem(`${ENVIRONMENT_FILE} names no file under envFiles that values could go into.`)
    const detail = [
      plan.names.join('\n'),
      plan.exists
        ? 'They are added at the end of the file. What is in it stays as it is.'
        : 'The file is not there yet and is made.',
      `The project ${key} stores these values. Its audit log keeps that you got them.`,
    ].join('\n\n')
    const question = `Write ${plan.names.length === 1 ? 'this value' : `these ${plan.names.length} values`} to ${plan.file}?`
    if ((await window.showWarningMessage(question, { modal: true, detail }, WRITE)) !== WRITE) return
    const values = await connection
      .call((client) => client.variableValues(key, plan.names))
      .catch((error: unknown) => {
        throw error instanceof PlatformError ? new CommandProblem(error.message) : error
      })
    const written = await desk.fill(plan, values)
    void window.showInformationMessage(
      written.length > 0 ? `Written to ${plan.file}: ${written.join(', ')}.` : `Nothing was written to ${plan.file}.`,
    )
    await desk.check()
  }

  const check = async () => {
    const { items } = await withNotice('Checking the environment', () => desk.check())
    const summary = checkSummary(items)
    const isFine = !items.some(({ status }) => status === 'missing' || status === 'problem')
    const show = isFine ? window.showInformationMessage : window.showWarningMessage
    const stored = await storedForMissing()
    const text = `Environment: ${summary}.`
    const answer = stored
      ? await show(`${text} The project has a stored value for ${stored.names.join(', ')}.`, USE_STORED, SEE)
      : await show(text, SEE)
    if (answer === SEE) await vscode.commands.executeCommand(`${ENVIRONMENT_VIEW_ID}.focus`)
    if (answer === USE_STORED && stored) await useStored(stored)
  }

  const startServices = async () => {
    try {
      const { services } = await withNotice('Starting the services', (signal) => desk.start(signal))
      const places = services.map(({ name, port }) => (port === null ? name : `${name} at port ${port}`))
      void window.showInformationMessage(`Running: ${places.join(', ')}.`)
    } catch (error) {
      const failed = desk.state?.services.find(({ status }) => status === 'failed')
      if (!failed || !(error instanceof CommandProblem)) throw error
      if ((await window.showWarningMessage(error.message, SEE_LOG)) === SEE_LOG) await showLog(failed.name)
    }
  }

  const propose = async () => {
    const { text, path, exists } = await desk.propose()
    if (exists) {
      // Somebody wrote it by hand, so it is only opened.
      await window.showTextDocument(vscode.Uri.file(path))
      return void window.showInformationMessage(
        `This project has a description already. Change it in ${ENVIRONMENT_FILE}.`,
      )
    }
    const document = await vscode.workspace.openTextDocument({ language: 'yaml', content: text })
    await window.showTextDocument(document)
    const question = `Read the proposal and correct it. Then save it as ${ENVIRONMENT_FILE}.`
    if ((await window.showInformationMessage(question, SAVE)) !== SAVE) return
    await desk.save(document.getText())
    await check()
  }

  const prepare = async () => {
    const items = [
      { label: 'Set up the project', description: 'The commands under "setup"', kind: 'setup' as const },
      { label: 'Fill the database', description: 'The commands under "seed"', kind: 'seed' as const },
    ]
    const chosen = await window.showQuickPick(
      items.map(({ label, description }) => ({ label, description })),
      { placeHolder: 'What should be done?' },
    )
    const found = items.find(({ label }) => label === chosen?.label)
    if (!found) return
    const shown = channel()
    shown.clear()
    try {
      await withNotice(found.label, (signal) => desk.runCommands(found.kind, (text) => shown.append(text), signal))
      void window.showInformationMessage(`${found.label}: done.`)
    } catch (error) {
      if (shown && error instanceof CommandProblem) shown.show()
      throw error
    }
  }

  const make = async () => {
    const shown = channel()
    shown.clear()
    const path = await withNotice('Making the environment', (signal) =>
      desk.makeOwn((text) => shown.append(text), signal),
    )
    if (path) await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(path), { forceNewWindow: true })
    return path
  }

  const remove = async (node?: Extract<EnvironmentNode, { type: 'folder' }>) => {
    const folders = await desk.ownFoldersHere()
    if (folders.length === 0) throw new CommandProblem('There is no environment of its own for this repository.')
    const branch =
      node?.made.branch ??
      (
        await window.showQuickPick(
          folders.map(({ made, hasChanges }) => ({
            label: made.branch,
            description: hasChanges ? 'Has changes' : 'Nothing changed',
          })),
          { placeHolder: 'Which one should be deleted?' },
        )
      )?.label
    if (!branch) return
    const found = folders.find(({ made }) => made.branch === branch)
    if (!found) throw new CommandProblem('This environment belongs to another repository. Open that one to delete it.')
    const cleanup = await desk.cleanupOf(found.made)
    const detail = [
      found.made.path,
      found.hasChanges
        ? 'Files in it changed since it was made. What was not committed is lost.'
        : 'Nothing in it changed since it was made.',
      'Its branch stays when it has commits of its own. The copies of files that set variables are deleted too.',
      cleanup.length > 0 && `These commands run there before, with your rights:\n\n${listed(cleanup, false)}`,
    ]
    const options = { modal: true, detail: detail.filter(Boolean).join('\n\n') }
    if ((await window.showWarningMessage(`Delete the environment ${branch}?`, options, DELETE)) !== DELETE) return
    const shown = channel()
    shown.clear()
    await desk.deleteOwn(found.made, cleanup, (text) => shown.append(text))
  }

  const canStartHere = async (): Promise<boolean> => {
    if (!(await desk.isRepositoryBusy().catch(() => false))) return true
    const detail =
      'Two runs in one folder change the same files and need the same ports. In a folder of its own, a run has its own ' +
      'branch, and its services get free ports. The database stays the same.'
    const answer = await window.showInformationMessage(
      'Another run works with this repository on this computer. Give this one a folder of its own?',
      { modal: true, detail },
      OWN,
      HERE,
    )
    if (answer === OWN) {
      await tell(async () => {
        if (await make()) void window.showInformationMessage('Start the run in the new window.')
      })
    }
    return answer === HERE
  }

  /** What a window that crashed left running. */
  const offerToStop = async (record: EnvironmentRecord) => {
    const names = record.services.map(({ name }) => name).join(', ')
    const question = `Services that ${PLATFORM_NAME} started for ${basename(record.root)} still run: ${names}. Its window is gone.`
    if ((await window.showWarningMessage(question, STOP, LEAVE)) !== STOP) return
    if (!(await desk.stopLeftover(record))) throw new CommandProblem(`Not all of them could be stopped: ${names}.`)
  }
  void desk
    .leftovers()
    .then((records) => Promise.all(records.map((record) => tell(() => offerToStop(record)))))
    .catch(() => {})

  const stopById = async (id: string) => {
    const { state } = desk
    if (state?.id === id && (state.status === 'running' || state.status === 'starting')) {
      const names = state.services.map(({ name }) => name).join(', ')
      const options = { modal: true, detail: names }
      if ((await window.showWarningMessage('Stop the services of this window?', options, STOP)) === STOP) {
        await desk.stop()
      }
      return
    }
    const left = (await desk.leftovers()).find((record) => record.id === id)
    if (left) return offerToStop(left)
    const other = await desk.inOtherWindow(id)
    throw new CommandProblem(
      other
        ? `These services belong to the window of the folder ${basename(other.root)}. Go there and run "ADLC: Stop Services".`
        : `These services do not run on this computer any more. When they run on another one, open the link there.`,
    )
  }

  const checkFor = async (key: string) => {
    const folder = place()?.folder.root
    if (!folder) throw new CommandProblem('Open the folder of the project and trust it. Then use the link again.')
    if ((await project()) !== key) {
      const question = `Check the folder ${basename(folder)} for the project ${key}?`
      const detail = `The web app then shows the checks of this folder under ${key}, only to you.`
      if ((await window.showInformationMessage(question, { modal: true, detail }, CHECK)) !== CHECK) return
      await access.memento.update(PROJECT_KEY, key)
    }
    await check()
  }

  const command = <Args extends unknown[]>(id: string, work: (...args: Args) => Promise<unknown>) =>
    vscode.commands.registerCommand(id, (...args: Args) => tell(() => work(...args)))
  return {
    desk,
    reporter,
    runChanged: async (run) => {
      if (run) await access.memento.update(PROJECT_KEY, run.projectKey)
      await desk.runChanged(run)
    },
    canStartHere,
    openLink: (parameters) =>
      tell(async () => {
        const [key, stop] = [parameters.get('project'), parameters.get('stop')]
        if (stop) await stopById(stop)
        else if (key) await checkFor(key)
      }),
    disposables: [
      tree,
      item,
      { dispose: () => output?.dispose() },
      window.registerTreeDataProvider(ENVIRONMENT_VIEW_ID, tree),
      command(COMMANDS.checkEnvironment, check),
      command(COMMANDS.startServices, startServices),
      command(COMMANDS.stopServices, () => desk.stop()),
      command(COMMANDS.showServiceLog, (node?: Extract<EnvironmentNode, { type: 'service' }>) =>
        showLog(node?.service.name),
      ),
      command(COMMANDS.proposeEnvironment, propose),
      command(COMMANDS.prepareEnvironment, prepare),
      command(COMMANDS.makeEnvironment, make),
      command(COMMANDS.deleteEnvironment, remove),
    ],
  }
}
