// The links that open VS Code ready to work (#238): sign in when nobody is, open the folder of the project, and show the
// project, the story or the run. Anybody can make such a link, so it starts nothing without a yes, trusts no folder, and
// changes neither the address of the platform nor who is signed in.
import {
  OpenTargetSchema,
  runLinkFor,
  type OpenTarget,
  type ProjectDetails,
  type RunDetail,
  type Story,
} from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'
import { basename } from 'node:path'
import * as vscode from 'vscode'
import { COMMANDS } from '../commands.js'
import { gitPath } from '../discovery/branch.js'
import { runPage, storyPage } from '../links.js'
import { gitRunner } from '../newProject/git.js'
import { PlatformError } from '../platform/client.js'
import { openPage, type PlatformAccess } from '../signIn.js'
import type { Runs } from '../runs/index.js'
import { STORIES_VIEW_ID } from '../views/stories.js'
import { runText, storyText } from './pages.js'
import { clone, isCloneOf, isFolder, nameOf, type Repository } from './repository.js'
import { isSameFolder, WaitingLinks, type WaitingLink } from './waiting.js'

/** The texts of stories and runs in an editor. */
const SCHEME = 'adlc-page'
const FOLDERS_KEY = 'adlc.projectFolders'
/** How long a link waits for the sign-in that is being checked. */
const CONNECT_WAIT_MS = 10_000
const LOOK_MS = 100

const CHOOSE = 'Choose the folder'
const THIS_FOLDER = 'Use the open folder'
const USE = 'Use it'
const START = 'Start a run'
const WEB = 'Open in the web app'

const { window } = vscode

/** Why a link goes no further. Its message is for the person. */
class Stop extends Error {}

/** Where the code of a project is on this computer. */
interface KnownFolder {
  path: string
  /** The repository that the person chose it for, although git does not say so. Empty: the project had none. */
  chosenFor?: string
}
/** By the address of the web app and the key of the project. */
type KnownFolders = Record<string, KnownFolder>

export interface OpenDeps extends PlatformAccess {
  runs: Pick<Runs, 'openLink' | 'startRun'>
  globalState: vscode.Memento
  /** A folder for the extension that every window shares. */
  storage: string
}

export interface OpenLinks {
  /** Resolves when somebody is signed in, after asking for it. False when nobody is. */
  signedIn: () => Promise<boolean>
  open: (parameters: URLSearchParams) => Promise<void>
  disposables: vscode.Disposable[]
}

interface Found {
  project: ProjectDetails['project']
  repository: Repository | null
  story: Story | null
  detail: RunDetail | null
}

const openFolders = () =>
  (vscode.workspace.workspaceFolders ?? []).filter(({ uri }) => uri.scheme === 'file').map(({ uri }) => uri.fsPath)

const withNotice = <T>(title: string, work: () => Promise<T>) =>
  window.withProgress({ location: vscode.ProgressLocation.Notification, title }, work)

function originOf(address: string | null): string | null {
  try {
    return address === null ? null : new URL(address).origin
  } catch {
    return null
  }
}

export function registerOpenLinks(deps: OpenDeps): OpenLinks {
  const { connection, ready, runs, globalState, storage } = deps
  const waiting = new WaitingLinks(storage)
  const pages = new Pages()
  /** Goes up with every link, so that one that still waits for the sign-in gives way to a newer one. */
  let latest = 0

  const signedIn = async () => {
    await ready
    const isNobody = () => ['signedOut', 'refused'].includes(connection.state.status)
    for (let waited = 0; connection.state.status === 'connecting' && waited < CONNECT_WAIT_MS; waited += LOOK_MS) {
      await sleep()
    }
    if (!isNobody()) return true
    let isAsking = true
    const asked = Promise.resolve(vscode.commands.executeCommand(COMMANDS.signIn)).finally(() => (isAsking = false))
    // Another window can sign in meanwhile, and that counts here too.
    const elsewhere = (async () => {
      while (isAsking && connection.state.status !== 'connected') await sleep()
    })()
    await Promise.race([asked, elsewhere])
    return !isNobody()
  }

  /** @param at The folder that was opened for this link. */
  const follow = async ({ platform, target }: Omit<WaitingLink, 'folder'>, at?: string): Promise<void> => {
    const turn = ++latest
    if (!(await signedIn()) || turn !== latest) return
    const { webUrl } = connection
    if (!webUrl || originOf(webUrl) !== platform) {
      throw new Stop(
        `This link is for ${platform}, and VS Code is signed in to ${webUrl ?? 'nothing'}. ` +
          `Nothing was changed. To use the link, sign in to that ${PLATFORM_NAME} first.`,
      )
    }
    const found = await read(target)
    if (!at) {
      const folder = await folderOf(`${platform} ${target.project}`, found)
      if (!folder) return
      if (!openFolders().some((open) => isSameFolder(open, folder))) {
        await waiting.put({ platform, target, folder })
        const options = { forceNewWindow: openFolders().length > 0 }
        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folder), options)
        return
      }
    }
    await show(webUrl, target, found)
  }

  const read = async ({ project: key, story, run }: OpenTarget): Promise<Found> => {
    // The same words for what is not there and for what the person may not see, so that a link tells nobody the difference.
    const nothing = () => new Stop('There is nothing behind this link that you can see. Ask for access to the project.')
    try {
      return await connection.call(async (client) => {
        const project = (await client.projects()).projects.find((one) => one.project.key === key)?.project
        if (!project) throw nothing()
        const [repository, details, detail] = await Promise.all([
          client.repository(key),
          story === undefined ? null : client.story(key, story),
          run === undefined ? null : client.run(key, run),
        ])
        return { project, repository, story: details?.story ?? null, detail }
      })
    } catch (error) {
      if (error instanceof PlatformError && ['not_found', 'forbidden'].includes(error.code ?? '')) throw nothing()
      throw error
    }
  }

  /** Where the code is. Undefined when the person gave no folder. */
  const folderOf = async (key: string, { project, repository }: Found): Promise<string | undefined> => {
    const git = await gitPath()
    const run = git ? gitRunner(git) : null
    const name = repository ? nameOf(repository) : ''
    const isClone = async (folder: string) => Boolean(run && repository && (await isCloneOf(run, folder, repository)))
    const known = globalState.get<KnownFolders>(FOLDERS_KEY, {})
    const remember = async (folder: KnownFolder) => {
      await globalState.update(FOLDERS_KEY, { ...globalState.get<KnownFolders>(FOLDERS_KEY, {}), [key]: folder })
      return folder.path
    }

    const last = known[key]
    const isLastGood = last && (await isFolder(last.path)) && (last.chosenFor === name || (await isClone(last.path)))
    if (isLastGood && openFolders().some((open) => isSameFolder(open, last.path))) return last.path
    for (const open of openFolders()) if (await isClone(open)) return remember({ path: open })
    if (isLastGood) return last.path

    const copy = `Clone ${name}`
    const [open] = openFolders()
    const choices = [CHOOSE, ...(repository ? [copy] : open ? [THIS_FOLDER] : [])]
    const detail = repository
      ? `Its code is ${name} at GitHub. VS Code remembers the folder for the next link.`
      : 'No repository is linked with it. VS Code remembers the folder for the next link.'
    const answer = await window.showInformationMessage(
      `Where is the code of ${project.key} on this computer?`,
      { modal: true, detail },
      ...choices,
    )
    if (answer === THIS_FOLDER && open) return remember({ path: open, chosenFor: '' })
    if (answer === CHOOSE) {
      const folder = await pickFolder(`The folder with the code of ${project.key}`, 'Use this folder')
      if (!folder) return
      if (await isClone(folder)) return remember({ path: folder })
      if (repository) {
        const question = `${basename(folder)} is not known as a copy of ${name}. Use it for ${project.key}?`
        const why = 'None of the addresses that git has for this folder is that repository.'
        if ((await window.showWarningMessage(question, { modal: true, detail: why }, USE)) !== USE) return
      }
      return remember({ path: folder, chosenFor: name })
    }
    if (answer !== copy || !repository) return
    if (!run)
      throw new Stop('VS Code does not find git, so nothing was cloned. Install git, or switch on its extension.')
    const parent = await pickFolder(`Where the new folder ${repository.name} goes`, 'Clone here')
    if (!parent) return
    const made = await withNotice(`Cloning ${name}`, () => clone(run, parent, repository))
    if ('problem' in made) throw new Stop(`${name} was not cloned: ${made.problem}.`)
    return remember({ path: made.folder })
  }

  const show = async (webUrl: string, target: OpenTarget, { project, story, detail }: Found): Promise<void> => {
    if (story) {
      await pages.show(story.key, storyText(story))
      // Not waited for: the message stays until the person answers.
      void offer(`${story.key} is open.`, storyPage(webUrl, story.key), async () => {
        await runs.startRun(story)
      })
      return
    }
    if (detail) {
      const { run } = detail
      const { runs: mine } = await connection.call((client) => client.myRuns())
      const ofStory = mine.find((one) => one.run.id === run.id)?.story ?? null
      await pages.show(`Run ${run.id.slice(0, 8)}`, runText(detail, ofStory))
      const { state } = connection
      const isMine = state.status === 'connected' && state.me.user.id === run.userId
      // It waits for VS Code, and this asks before it starts.
      if (isMine && run.purpose === 'work' && ['requested', 'queued'].includes(run.status)) {
        return runs.openLink('/run', new URL(runLinkFor(project.key, run.id)).searchParams)
      }
      void offer(`The run of ${run.workflowName} is open.`, runPage(webUrl, { projectKey: project.key, runId: run.id }))
      return
    }
    await vscode.commands.executeCommand(`${STORIES_VIEW_ID}.focus`)
    void offer(`${project.key} ${project.name} is open.`, `${webUrl}/projects/${target.project}`)
  }

  const tell = async (work: () => Promise<void>) => {
    try {
      await work()
    } catch (error) {
      if (error instanceof Stop) return void window.showWarningMessage(error.message)
      const reason = error instanceof PlatformError ? error.message : 'Something went wrong. Use the link again.'
      void window.showErrorMessage(`The link could not be opened. ${reason}`)
    }
  }

  const open = async (parameters: URLSearchParams) => {
    const target = OpenTargetSchema.safeParse(Object.fromEntries(parameters)).data
    const platform = originOf(parameters.get('platform'))
    if (!target || !platform?.startsWith('http')) {
      return void window.showWarningMessage('This link does not lead to a project, a story or a run.')
    }
    await tell(() => follow({ platform, target }))
  }

  /** A link that another window got for the folder of this one. */
  const look = () =>
    tell(async () => {
      const link = openFolders().length > 0 ? await waiting.take(openFolders()) : null
      if (link) await follow(link, link.folder)
    })
  void look()

  return {
    signedIn,
    open,
    disposables: [
      vscode.workspace.registerTextDocumentContentProvider(SCHEME, pages),
      pages,
      // The folder can be open already, and then its window only comes to the front.
      window.onDidChangeWindowState(({ focused }) => {
        if (focused) void look()
      }),
    ],
  }
}

const sleep = () => new Promise((resolve) => setTimeout(resolve, LOOK_MS))

async function pickFolder(title: string, openLabel: string): Promise<string | undefined> {
  const only = { canSelectFiles: false, canSelectFolders: true, canSelectMany: false }
  const [uri] = (await window.showOpenDialog({ title, openLabel, ...only })) ?? []
  return uri?.scheme === 'file' ? uri.fsPath : undefined
}

async function offer(message: string, page: string, start?: () => Promise<void>): Promise<void> {
  const answer = await window.showInformationMessage(message, ...(start ? [START] : []), WEB)
  if (answer === WEB) await openPage(page)
  else if (answer === START) await start?.()
}

/** Texts that nobody can change, by the path of their address. */
class Pages implements vscode.TextDocumentContentProvider {
  private readonly texts = new Map<string, string>()
  private readonly changed = new vscode.EventEmitter<vscode.Uri>()
  readonly onDidChange = this.changed.event

  // VS Code opens the editors of the last time again, and the text is not kept.
  provideTextDocumentContent = ({ path }: vscode.Uri) =>
    this.texts.get(path) ?? 'This is shown only once. Use the link again.\n'

  async show(title: string, text: string): Promise<void> {
    const uri = vscode.Uri.from({ scheme: SCHEME, path: `/${title}.txt` })
    this.texts.set(uri.path, text)
    // For an editor that shows an older one.
    this.changed.fire(uri)
    await window.showTextDocument(await vscode.workspace.openTextDocument(uri), { preview: true })
  }

  dispose(): void {
    this.changed.dispose()
  }
}
