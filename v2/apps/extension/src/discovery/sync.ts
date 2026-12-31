// Sends the agents and skills of a folder to the catalog of a project. Only when someone asks, and confirms: the sync
// replaces what an earlier one put there.
import { actorFor, can, type Project } from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'
import { kindOf } from '@adlc/core/discovery'
import * as vscode from 'vscode'
import { COMMANDS } from '../commands.js'
import { PlatformError, type PlatformClient } from '../platform/client.js'
import type { Connection } from '../platform/connection.js'
import { branchOf } from './branch.js'
import type { Discovery } from './discovery.js'
import type { FolderScan } from './workspace.js'

export interface SyncDeps {
  connection: Connection<PlatformClient>
  /** Resolves once the stored sign-in is known. */
  ready: Promise<void>
  discovery: Discovery
  /** Of this workspace. Not a setting: a repository can carry those, and would then choose the project. */
  memento: vscode.Memento
}

const TITLE = 'Sync agents and skills'
const SYNC = 'Sync'
const OTHER_PROJECT = 'Other project'
const NAMED_FILES = 5

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`
/** The project a folder was last synced to. */
export const projectKeyOf = (folder: vscode.WorkspaceFolder) => `adlc.project:${folder.uri.toString()}`

export async function syncCatalog(deps: SyncDeps): Promise<void> {
  const { connection, ready } = deps
  await ready
  const { status } = connection.state
  if (status === 'signedOut' || status === 'refused') return offerSignIn()
  try {
    // One client for all of it: signing in elsewhere meanwhile must not send the files to another platform.
    await connection.call((client) => run(deps, client))
  } catch (error) {
    if (error instanceof PlatformError && error.failure === 'refused') return offerSignIn()
    const reason = error instanceof PlatformError ? error.message : 'Something went wrong. Try again.'
    void vscode.window.showErrorMessage(`The agents and skills were not synced. ${reason}`)
  }
}

async function offerSignIn(): Promise<void> {
  const message = `Sign in to ${PLATFORM_NAME} to sync agents and skills.`
  if (await vscode.window.showInformationMessage(message, 'Sign in')) {
    await vscode.commands.executeCommand(COMMANDS.signIn)
  }
}

async function run({ discovery, memento }: SyncDeps, client: PlatformClient): Promise<void> {
  // Read again, so that what is confirmed and sent is what the files hold now.
  const scan = await pickFolder(await discovery.refresh())
  if (!scan) return
  const { me, projects } = await loadProjects(client)
  const allowed = projects.filter(({ role }) => can(actorFor(me.user, role), 'agent.configure'))
  if (allowed.length === 0) {
    const reason = 'Only leads and owners of a project can change its agents and skills.'
    void vscode.window.showInformationMessage(`There is no project you can sync to. ${reason}`)
    return
  }
  const choices = allowed.map(({ project }) => project)
  const remembered = memento.get<string>(projectKeyOf(scan.folder))
  let project =
    choices.length === 1 ? choices[0] : (choices.find(({ key }) => key === remembered) ?? (await pickProject(choices)))
  const branch = await branchOf(scan.folder)
  for (;;) {
    if (!project) return
    const answer = await confirm(scan, branch, project, choices.length > 1)
    if (answer === SYNC) break
    project = answer === OTHER_PROJECT ? await pickProject(choices) : undefined
  }

  const { key } = project
  const files = scan.found.map(({ definition }) => ({ path: definition.sourcePath, content: definition.raw }))
  const { agents, skills, added, updated, removed } = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Syncing agents and skills to ${key}` },
    () => client.syncCatalog(key, { branch, files }),
  )
  await memento.update(projectKeyOf(scan.folder), key)
  const changes = `${added} added, ${updated} updated, ${removed} removed`
  void vscode.window.showInformationMessage(
    `Synced ${plural(agents, 'agent')} and ${plural(skills, 'skill')} to ${key}: ${changes}.`,
  )
}

async function loadProjects(client: PlatformClient) {
  const [me, { projects }] = await Promise.all([client.me(), client.projects()])
  return { me, projects }
}

async function pickFolder(scans: readonly FolderScan[]): Promise<FolderScan | undefined> {
  if (scans.length === 0) {
    void vscode.window.showInformationMessage('Open the folder that holds your agents and skills first.')
    return undefined
  }
  if (scans.length === 1) return scans[0]
  const items = scans.map((scan) => ({ label: scan.folder.name, description: contentsOf(scan), scan }))
  return (await vscode.window.showQuickPick(items, { title: TITLE, placeHolder: 'The folder to sync' }))?.scan
}

async function pickProject(projects: Project[]): Promise<Project | undefined> {
  const items = projects.map((project) => ({ label: project.key, description: project.name, project }))
  return (await vscode.window.showQuickPick(items, { title: TITLE, placeHolder: 'The project to sync to' }))?.project
}

function contentsOf({ found }: FolderScan): string {
  const skills = found.filter(({ definition }) => kindOf(definition.sourceKind) === 'skill').length
  return `${plural(found.length - skills, 'agent')} and ${plural(skills, 'skill')}`
}

function confirm(scan: FolderScan, branch: string, project: Project, hasOthers: boolean): Thenable<string | undefined> {
  const { folder, unreadable } = scan
  const detail = [
    `They come from the folder ${folder.name}, branch ${branch}. Repository agents and skills of the project that ` +
      'are not among them are removed, unless a workflow uses them.',
  ]
  if (unreadable.length > 0) {
    const names = unreadable.slice(0, NAMED_FILES).map(({ path }) => path)
    const more = unreadable.length - names.length
    const list = [...names, ...(more > 0 ? [`${more} more`] : [])].join(', ')
    detail.push(`${plural(unreadable.length, 'file')} cannot be read and will be left out: ${list}.`)
  }
  return vscode.window.showWarningMessage(
    `Sync ${contentsOf(scan)} to ${project.key} (${project.name})?`,
    { modal: true, detail: detail.join('\n\n') },
    SYNC,
    ...(hasOthers ? [OTHER_PROJECT] : []),
  )
}
