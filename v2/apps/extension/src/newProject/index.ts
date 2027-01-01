// The command that makes a new project from a template: the files, git with a first commit and, when the person wants it, a
// push to an empty GitHub repository. It writes only into an empty folder, and starts no program but git.
import { actorFor, can, GitHubRepoUrlSchema, type ProjectDetails } from '@adlc/contracts'
import { join } from 'node:path'
import * as vscode from 'vscode'
import { COMMANDS } from '../commands.js'
import { gitPath } from '../discovery/branch.js'
import { PlatformError } from '../platform/client.js'
import { withPlatform, type PlatformAccess } from '../signIn.js'
import { FIRST_BRANCH, firstCommit, gitRunner, isEmptyRepository, pushTo, type RunGit } from './git.js'
import { filesOf, isEmptyFolder, TEMPLATES, writeFiles } from './templates.js'

const PUSH = 'Push'
const PUSH_AND_LINK = 'Push and link'
const AGAIN = 'Try again'
const OPEN = 'Open'
const OPEN_NEW = 'Open in a new window'

const { window } = vscode

export interface NewProjectDeps extends PlatformAccess {
  extensionPath: string
}

interface Made {
  /** Where it is. */
  folder: string
  uri: vscode.Uri
  project: ProjectDetails['project']
  /** Whether the person may link a repository with the project. */
  mayLink: boolean
  run: RunGit
}

const withNotice = <T>(title: string, work: () => Promise<T>) =>
  window.withProgress({ location: vscode.ProgressLocation.Notification, title }, work)

export const registerNewProject = (deps: NewProjectDeps): vscode.Disposable =>
  vscode.commands.registerCommand(COMMANDS.newProject, () =>
    withPlatform(deps, 'make a new project', async () => {
      const made = await make(deps)
      if (!made) return
      const url = await push(made)
      if (url?.link) await link(deps, made, url.address)
      await offerToOpen(made)
    }),
  )

/** The files and the first commit. Undefined when there is no commit, and the person knows why. */
async function make({ connection, extensionPath }: NewProjectDeps): Promise<Made | undefined> {
  const [me, { projects }] = await connection.call((client) => Promise.all([client.me(), client.projects()]))
  if (projects.length === 0) {
    void window.showInformationMessage('You are in no project yet. Make one in the web app first.')
    return
  }
  const items = projects.map((value) => ({ label: value.project.key, description: value.project.name, value }))
  const chosen = (await window.showQuickPick(items, { placeHolder: 'Which project of the platform is the code for?' }))
    ?.value
  if (!chosen) return
  const template = await window.showQuickPick([...TEMPLATES], { placeHolder: 'What does it start with?' })
  if (!template) return
  const extra = await window.showQuickPick(
    [
      { label: 'No', detail: 'Only the template', devcontainer: false },
      { label: 'Yes', detail: 'Adds .devcontainer/devcontainer.json. Nothing is started.', devcontainer: true },
    ],
    { placeHolder: 'Add a description for the Dev Containers extension of VS Code?' },
  )
  if (!extra) return
  const [uri] =
    (await window.showOpenDialog({
      title: 'An empty folder for the new project',
      openLabel: 'Use this folder',
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
    })) ?? []
  if (!uri) return
  const folder = uri.fsPath
  const refuse = (message: string) => void window.showErrorMessage(message)
  if (uri.scheme !== 'file' || !(await isEmptyFolder(folder))) {
    return refuse('That folder is not empty, so nothing was written. Choose an empty one, or make a new one.')
  }
  const git = await gitPath()
  if (!git) return refuse('VS Code does not find git, so nothing was written. Install git, or switch on its extension.')

  const { project } = chosen
  try {
    const files = await filesOf(join(extensionPath, 'templates'), template, project, extra)
    await writeFiles(folder, files)
  } catch (error) {
    // Such as a folder that nobody may write to. The message of Node names the file.
    return refuse(`Not all files could be written. ${error instanceof Error ? error.message : ''}`.trim())
  }
  const run = gitRunner(git)
  const problem = await withNotice('Making the first commit', () =>
    firstCommit(run, folder, `Start from the ${template.label} template`),
  )
  const mayLink = can(actorFor(me.user, chosen.role), 'repo.manage')
  const made = { folder, uri, project, mayLink, run }
  if (!problem) return made
  await window.showWarningMessage(`The files are in ${folder}, but ${problem}`)
  await offerToOpen(made)
  return
}

/** Undefined when nothing was pushed. The local project stays as it is. */
async function push({ folder, project, mayLink, run }: Made): Promise<{ address: string; link: boolean } | undefined> {
  let address = ''
  for (;;) {
    const answer = await window.showInputBox({
      title: 'Push it to GitHub?',
      prompt:
        'The address of an empty repository that you made there. Leave it empty to keep the project on this computer',
      placeHolder: 'https://github.com/octocat/hello-world',
      value: address,
      ignoreFocusOut: true,
      validateInput: (value) =>
        !value.trim() || GitHubRepoUrlSchema.safeParse(value).success
          ? undefined
          : 'Give an address such as https://github.com/octocat/hello-world, or nothing.',
    })
    const url = GitHubRepoUrlSchema.safeParse(answer).data
    if (!url) return
    address = url
    const problem = await pushOnce(url)
    if (typeof problem !== 'string') return problem
    const how = `The project stays in ${folder}. Try again here, or there with: git push -u origin ${FIRST_BRANCH}`
    if ((await window.showErrorMessage(`${problem} ${how}`, AGAIN)) !== AGAIN) return
  }

  async function pushOnce(url: string) {
    const name = new URL(url).pathname.slice(1).replace(/\.git$|\/$/g, '')
    const isEmpty = await withNotice(`Looking at ${name}`, () => isEmptyRepository(run, folder, url))
    if (typeof isEmpty === 'object') return `git cannot read ${name}: ${isEmpty.reason}.`
    if (!isEmpty) return `${name} is not empty, so nothing was pushed. Make a new repository without a README.`
    const choices = mayLink ? [PUSH_AND_LINK, PUSH] : [PUSH]
    const detail = [
      `The branch ${FIRST_BRANCH} with the files of the template goes there, with your rights. Everybody who can see that repository can then read them.`,
      mayLink &&
        `${PUSH_AND_LINK} also makes it the repository of the project ${project.key}, whose members can then read its code in the web app.`,
    ]
    const options = { modal: true, detail: detail.filter(Boolean).join('\n\n') }
    const answer = await window.showWarningMessage(`Push to ${name} at GitHub?`, options, ...choices)
    if (!answer) return
    const problem = await withNotice(`Pushing to ${name}`, () => pushTo(run, folder, url))
    return problem ? `The push to ${name} failed: ${problem}.` : { address: url, link: answer === PUSH_AND_LINK }
  }
}

async function link({ connection }: NewProjectDeps, { project }: Made, url: string): Promise<void> {
  try {
    await connection.call((client) => client.linkRepository(project.key, { url }))
  } catch (error) {
    const reason = error instanceof PlatformError ? error.message : 'Something went wrong.'
    await window.showWarningMessage(
      `The code is at GitHub, but it is not linked with ${project.key}. ${reason} You can link it on the Code page of the project.`,
    )
  }
}

async function offerToOpen({ folder, uri }: Pick<Made, 'folder' | 'uri'>): Promise<void> {
  const answer = await window.showInformationMessage(`The new project is in ${folder}.`, OPEN, OPEN_NEW)
  if (!answer) return
  await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: answer === OPEN_NEW })
}
