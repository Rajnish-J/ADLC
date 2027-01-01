// Links that open VS Code, from the link to what is shown, with real folders and real git.
import { ComputerRequestSchema, openLinkFor, signedInLinkFor, type OpenTarget } from '@adlc/contracts'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { ME, projectWith, storyWith, WEB_URL } from '../testing/platform.js'
import { FakeRun, uuid } from '../testing/runs.js'
import { openWindow } from '../testing/session.js'
import * as vscode from '../testing/vscode.js'

const { window, env } = vscode
let here: Awaited<ReturnType<typeof openWindow>>
let other: TempFolder
/** The folders that VS Code was told to open. */
let opened: { path: string; forceNewWindow: boolean }[]
const focused = vi.fn()

beforeEach(async () => {
  here = await openWindow()
  other = await tempFolder()
  opened = []
  vscode.otherCommands.set('vscode.openFolder', (uri: vscode.FakeUri, options: { forceNewWindow: boolean }) => {
    opened.push({ path: uri.fsPath, ...options })
  })
  vscode.otherCommands.set('adlc.stories.focus', focused)
  here.platform.repository = 'acme/shop'
  here.platform.stories = [storyWith(12, 'Fix the *login*', { description: 'It [fails](command:x).' })]
})
afterEach(async () => {
  await here.close()
  await other.remove()
  window.showOpenDialog.mockReset().mockResolvedValue(undefined)
  vi.unstubAllEnvs()
})

const linkTo = (more: Partial<OpenTarget> = {}, platform = WEB_URL) =>
  openLinkFor(platform, { project: 'DEMO', ...more })
const follow = (more?: Partial<OpenTarget>) => vscode.openLink(linkTo(more))
const makeClone = (folder: TempFolder, name = 'acme/shop') => {
  folder.git('init', '--quiet')
  folder.git('remote', 'add', 'origin', `https://github.com/${name}.git`)
}
const pick = (folder: TempFolder) => window.showOpenDialog.mockResolvedValueOnce([vscode.Uri.file(folder.root)])
const pages = () => window.showTextDocument.mock.calls.map(([document]) => document.getText())
const WHERE = 'Where is the code of DEMO'
const questions = () => here.shown.filter(([message]) => message.includes(WHERE))

describe('in the window of the project', () => {
  beforeEach(() => makeClone(here.folder))

  it('shows a story as plain text, and starts nothing', async () => {
    here.start()
    await follow({ story: 12 })
    expect(pages()).toEqual([expect.stringContaining('DEMO-12  Fix the *login*')])
    expect(pages()[0]).toContain('It [fails](command:x).')
    await here.says('DEMO-12 is open.')
    expect([here.opened, opened, questions()]).toEqual([[], [], []])
    expect(here.platform.requests.filter(({ method, path }) => method === 'POST' && path.includes('/runs'))).toEqual([])
  })

  it('shows a project in the view of the stories', async () => {
    here.start()
    here.reply('DEMO Demo is open', 'Open in the web app')
    await follow()
    expect(focused).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(String(env.openExternal.mock.lastCall![0])).toBe(`${WEB_URL}/projects/DEMO`))
  })

  it('shows a run that is over', async () => {
    here.platform.runs = [new FakeRun([{ harness: 'claude-code' }], { status: 'completed' })]
    here.start()
    await follow({ run: uuid(1) })
    expect(pages()).toEqual([expect.stringContaining('Status: completed')])
    await here.says('The run of Fix is open.')
  })

  it('asks before it starts a run that waits, and only the person who asked for it', async () => {
    const run = new FakeRun([{ harness: 'claude-code' }], { clientId: 'another-window', userId: uuid(77) })
    here.platform.runs = [run]
    here.start()
    await follow({ run: uuid(1) })
    await here.says('The run of Fix is open.')
    run.run.userId = ME.user.id
    await follow({ run: uuid(1) })
    await here.says('in Claude Code?')
    expect(run.run.status).toBe('requested')
    expect(here.opened).toEqual([])
  })

  it.each([
    ['a story', { story: 99 }],
    ['a run', { run: uuid(55) }],
    ['a project', { project: 'OTHER' }],
  ])('says the same about %s that is not there and one that the person may not see', async (_name, target) => {
    here.start()
    await follow(target)
    const said = here.shown.map(([message]) => message)
    expect(said).toEqual(['There is nothing behind this link that you can see. Ask for access to the project.'])
    expect(pages()).toEqual([])
  })

  it('does not know the project of others by another message', async () => {
    here.platform.projects = [projectWith('MINE', 'Mine', 'lead')]
    here.start()
    await follow({ story: 12 })
    await here.says('There is nothing behind this link that you can see.')
    expect(here.platform.requests.some(({ path }) => path.includes('/projects/DEMO'))).toBe(false)
  })

  it('stops at a link for another platform, and changes nothing', async () => {
    const before = [...here.context.secrets.values]
    here.start()
    for (const platform of ['https://evil.example', `${WEB_URL}.evil.example`, 'https://ada@evil.example/x']) {
      await vscode.openLink(linkTo({ story: 12 }, platform))
    }
    expect(here.shown.every(([message]) => message.includes('Nothing was changed.'))).toBe(true)
    expect(here.shown).toHaveLength(3)
    expect([...here.context.secrets.values]).toEqual(before)
    expect(pages()).toEqual([])
    expect(here.platform.requests.some(({ path }) => path.includes('/projects/'))).toBe(false)
  })

  it.each(['/open', '/open?project=DEMO', `/open?platform=x&project=DEMO`, `/open?platform=${WEB_URL}&project=../me`])(
    'refuses %s',
    async (path) => {
      here.start()
      await vscode.openLink(`vscode://adlc.adlc-extension${path}`)
      await here.says('does not lead to a project, a story or a run')
    },
  )
})

describe('in another window', () => {
  it('opens the remembered folder, and the window there shows the story once', async () => {
    makeClone(other)
    const ofComputer = here.context.savedState
    here.start()
    here.reply(WHERE, 'Choose the folder')
    pick(other)
    await follow({ story: 12 })
    expect(opened).toEqual([{ path: other.root, forceNewWindow: true }])
    expect(pages()).toEqual([])

    await here.reopenIn(other.root, ofComputer)
    await here.says('DEMO-12 is open.')
    expect(pages()).toHaveLength(1)
    await here.restart()
    vscode.setFocused(true)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(pages()).toHaveLength(1)

    await here.reopenIn(here.folder.root, ofComputer)
    await follow()
    expect(questions()).toHaveLength(1)
    expect(opened).toHaveLength(2)
  })

  it('uses this window when no folder is open in it', async () => {
    makeClone(other)
    here.start()
    vscode.openFolders()
    here.reply(WHERE, 'Choose the folder')
    pick(other)
    await follow()
    expect(opened).toEqual([{ path: other.root, forceNewWindow: false }])
  })

  it('goes on when the folder is open in a window already, and that one comes to the front', async () => {
    makeClone(other)
    here.start()
    here.reply(WHERE, 'Choose the folder')
    pick(other)
    await follow({ story: 12 })
    vscode.openRealFolder('work', other.root)
    vscode.setFocused(true)
    await here.says('DEMO-12 is open.')
  })

  it('takes a folder that is no copy only after a yes, and asks again when the repository is another one', async () => {
    makeClone(other, 'ada/else')
    here.start()
    for (const answer of [undefined, 'Use it']) {
      here.reply(WHERE, 'Choose the folder')
      here.reply('is not known as a copy of acme/shop', answer)
      pick(other)
      await follow()
      expect(opened).toHaveLength(answer ? 1 : 0)
    }
    await follow()
    expect([opened.length, questions().length]).toEqual([2, 2])
    here.platform.repository = 'acme/new-shop'
    await follow()
    expect([opened.length, questions().length]).toEqual([2, 3])
  })

  it('asks for the folder of a project without a repository', async () => {
    here.platform.repository = null
    here.start()
    here.reply(WHERE, 'Use the open folder')
    await follow({ story: 12 })
    await follow({ story: 12 })
    expect(questions()).toHaveLength(1)
    expect([pages().length, opened]).toEqual([2, []])
  })

  it('clones the repository where the person says, and never over something', async () => {
    const gitHub = await tempFolder()
    execFileSync('git', ['init', '--quiet', '--bare', 'acme/shop.git'], { cwd: gitHub.root })
    // git goes to the folder when it is told to go to GitHub.
    vi.stubEnv('GIT_CONFIG_COUNT', '1')
    vi.stubEnv('GIT_CONFIG_KEY_0', `url.${pathToFileURL(gitHub.root).href}/.insteadOf`)
    vi.stubEnv('GIT_CONFIG_VALUE_0', 'https://github.com/')
    here.start()
    here.reply(WHERE, 'Clone acme/shop')
    pick(other)
    await follow()
    expect(opened).toEqual([{ path: other.at('shop'), forceNewWindow: true }])
    expect(other.exists('shop/.git')).toBe(true)

    here.context.savedState.clear()
    here.reply(WHERE, 'Clone acme/shop')
    pick(other)
    await follow()
    await here.says('is there already')
    expect(opened).toHaveLength(1)
    await gitHub.remove()
  })
})

describe('when nobody is signed in', () => {
  const CODE = 'k'.repeat(43)
  const signOut = () => here.context.secrets.values.clear()
  const sayYes = async () => {
    await vi.waitFor(() => expect(env.openExternal).toHaveBeenCalled())
    const page = new URL(String(env.openExternal.mock.lastCall![0]))
    const request = ComputerRequestSchema.parse(Object.fromEntries(page.searchParams))
    here.platform.codes.set(CODE, request.challenge)
    await vscode.openLink(signedInLinkFor(request, CODE))
  }

  it('starts the sign-in, and goes on after it', async () => {
    makeClone(here.folder)
    signOut()
    here.start()
    window.showInputBox.mockResolvedValueOnce(here.platform.url)
    const done = follow({ story: 12 })
    await sayYes()
    await done
    expect(pages()).toHaveLength(1)
  })

  it('goes on when another window signs in', async () => {
    makeClone(here.folder)
    const [[key, value]] = [...here.context.secrets.values] as [[string, string]]
    signOut()
    here.start()
    // The person leaves the box open.
    let close = () => {}
    window.showInputBox.mockReturnValueOnce(new Promise((resolve) => (close = () => resolve(undefined))))
    const done = follow({ story: 12 })
    await vi.waitFor(() => expect(window.showInputBox).toHaveBeenCalled())
    await here.context.secrets.store(key, value)
    await done
    close()
    expect(pages()).toHaveLength(1)
  })

  it('stops when the person does not sign in', async () => {
    signOut()
    here.start()
    await follow({ story: 12 })
    expect([window.showInputBox.mock.calls.length, here.shown, pages()]).toEqual([1, [], []])
  })

  it('does the same for the links to runs', async () => {
    here.platform.runs = [new FakeRun([{ harness: 'claude-code' }], { status: 'completed' })]
    signOut()
    here.start()
    window.showInputBox.mockResolvedValueOnce(here.platform.url)
    const done = vscode.openLink(`vscode://adlc.adlc-extension/run?project=DEMO&run=${uuid(1)}`)
    await sayYes()
    await done
    await here.says('does not wait for VS Code any more')
  })
})
