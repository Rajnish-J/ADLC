import type { ExtensionContext } from 'vscode'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { activate } from '../extension.js'
import { projectWith, startPlatform, TOKEN, WEB_URL } from '../testing/platform.js'
import * as vscode from '../testing/vscode.js'

const { commands, git, openFolders, statusBarItem, window, writeFile } = vscode
const AGENT = '---\ndescription: Reviews\n---\n\nReview.\n'

let platform: Awaited<ReturnType<typeof startPlatform>>
let context: ReturnType<typeof vscode.fakeContext>
beforeEach(async () => {
  platform = await startPlatform()
  context = vscode.fakeContext()
  openFolders({ app: { '.claude/agents/reviewer.md': AGENT } })
})
afterEach(async () => {
  for (const item of context.subscriptions) item.dispose()
  await platform.close()
  openFolders()
  git.branch = 'main'
  for (const ask of [
    window.showWarningMessage,
    window.showInformationMessage,
    window.showErrorMessage,
    window.showInputBox,
  ]) {
    ask.mockReset().mockResolvedValue(undefined)
  }
  window.showQuickPick.mockReset().mockResolvedValue(undefined)
})

async function start({ isSignedIn = true } = {}) {
  if (isSignedIn) {
    const credentials = { url: platform.url, webUrl: WEB_URL, token: TOKEN }
    context.secrets.values.set('adlc.credentials', JSON.stringify(credentials))
  }
  activate(context as unknown as ExtensionContext)
  await vi.waitFor(() => expect(statusBarItem.text).toContain(isSignedIn ? 'Connected' : 'Sign in'))
}
const sync = () => commands.executeCommand('adlc.syncCatalog')
const confirmWith = (...answers: (string | undefined)[]) => {
  for (const answer of answers) window.showWarningMessage.mockResolvedValueOnce(answer)
}
const pick = (label: string) =>
  window.showQuickPick.mockImplementationOnce(async (items) => items.find((item) => item.label === label))
const labelsOffered = () => window.showQuickPick.mock.calls.map(([items]) => items.map(({ label }) => label))

describe('what is sent', () => {
  it('sends the files of the folder after a confirmation, and reports the result', async () => {
    await start()
    confirmWith('Sync')
    await sync()
    expect(platform.synced).toEqual([
      { key: 'DEMO', input: { branch: 'main', files: [{ path: '.claude/agents/reviewer.md', content: AGENT }] } },
    ])
    const [question, options, ...buttons] = window.showWarningMessage.mock.calls[0]!
    expect(question).toBe('Sync 1 agent and 0 skills to DEMO (Demo)?')
    expect(options).toMatchObject({ modal: true, detail: expect.stringContaining('are removed') })
    expect(buttons).toEqual(['Sync'])
    expect(window.showInformationMessage).toHaveBeenCalledExactlyOnceWith(
      'Synced 1 agent and 0 skills to DEMO: 1 added, 0 updated, 0 removed.',
    )
  })

  it('sends a definition once, and leaves out what cannot be read but says so', async () => {
    openFolders({
      app: {
        '.claude/agents/reviewer.md': AGENT,
        '.github/agents/reviewer.agent.md': AGENT,
        '.claude/agents/broken.md': '---\nname: [\n---\n',
      },
    })
    await start()
    confirmWith('Sync')
    await sync()
    expect(platform.synced[0]!.input.files.map(({ path }) => path)).toEqual(['.claude/agents/reviewer.md'])
    const [, options] = window.showWarningMessage.mock.calls[0]!
    expect(options).toMatchObject({
      detail: expect.stringContaining('1 file cannot be read and will be left out: .claude/agents/broken.md.'),
    })
  })

  it('reads the files again first', async () => {
    await start()
    writeFile('app/.claude/agents/reviewer.md', 'Newer.')
    confirmWith('Sync')
    await sync()
    expect(platform.synced[0]!.input.files[0]!.content).toBe('Newer.')
  })

  it.each([[null], [undefined], ['not a..branch']])('names the branch `workspace` when git says %s', async (branch) => {
    git.branch = branch
    await start()
    confirmWith('Sync')
    await sync()
    expect(platform.synced[0]!.input.branch).toBe('workspace')
  })

  it('can empty the catalog, when the last definition is gone', async () => {
    openFolders({ app: {} })
    await start()
    confirmWith('Sync')
    await sync()
    expect(platform.synced[0]!.input.files).toEqual([])
  })
})

describe('where it goes', () => {
  beforeEach(() => {
    platform.projects = [
      projectWith('DEMO', 'Demo', 'lead'),
      projectWith('SHOP', 'Shop', 'owner'),
      projectWith('READ', 'Read', 'developer'),
    ]
  })

  it('asks for a project the person may change, and remembers it', async () => {
    await start()
    pick('SHOP')
    confirmWith('Sync')
    await sync()
    expect(labelsOffered()).toEqual([['DEMO', 'SHOP']])
    confirmWith('Sync')
    await sync()
    expect(window.showQuickPick).toHaveBeenCalledOnce()
    expect(platform.synced.map(({ key }) => key)).toEqual(['SHOP', 'SHOP'])
  })

  it('lets the person choose another project before sending', async () => {
    await start()
    pick('SHOP')
    pick('DEMO')
    confirmWith('Other project', 'Sync')
    await sync()
    expect(platform.synced.map(({ key }) => key)).toEqual(['DEMO'])
  })

  it('asks for the folder when several are open', async () => {
    platform.projects = platform.projects.slice(0, 1)
    openFolders({ api: { 'AGENTS.md': '# Api' }, web: { 'AGENTS.md': '# Web' } })
    await start()
    pick('web')
    confirmWith('Sync')
    await sync()
    expect(platform.synced[0]!.input.files).toEqual([{ path: 'AGENTS.md', content: '# Web' }])
  })

  it('explains when there is no project the person may change', async () => {
    platform.projects = [projectWith('READ', 'Read', 'developer')]
    await start()
    await sync()
    expect(window.showInformationMessage).toHaveBeenCalledWith(expect.stringContaining('Only leads and owners'))
    expect(window.showWarningMessage).not.toHaveBeenCalled()
  })
})

describe('what is not sent', () => {
  it.each([
    ['the project is not chosen', () => {}],
    ['the confirmation is closed', () => pick('SHOP')],
    [
      'no other project is chosen',
      () => {
        pick('SHOP')
        confirmWith('Other project')
      },
    ],
  ])('nothing when %s', async (_name, answers) => {
    platform.projects = [projectWith('DEMO', 'Demo', 'lead'), projectWith('SHOP', 'Shop', 'owner')]
    await start()
    answers()
    await sync()
    expect(platform.synced).toEqual([])
    expect(window.showErrorMessage).not.toHaveBeenCalled()
  })

  it('nothing without a folder', async () => {
    openFolders()
    await start()
    await sync()
    expect(window.showInformationMessage).toHaveBeenCalledWith(expect.stringContaining('Open the folder'))
  })

  it('nothing when nobody is signed in, and offers to sign in', async () => {
    await start({ isSignedIn: false })
    window.showInformationMessage.mockResolvedValueOnce('Sign in')
    await sync()
    expect(window.showInputBox).toHaveBeenCalledOnce()
    expect(platform.requests).toEqual([])
  })

  it('asks for a new sign-in when the token was revoked meanwhile', async () => {
    await start()
    platform.tokens.clear()
    await sync()
    expect(window.showInformationMessage).toHaveBeenCalledWith(expect.stringContaining('Sign in'), 'Sign in')
    expect(statusBarItem.text).toContain('Sign in again')
  })

  it.each([
    ['a linked repository', { status: 409, error: 'repository_linked', message: 'It follows GitHub.' }],
    ['a missing permission', { status: 403, error: 'forbidden', message: 'You may not do that.' }],
    ['no orchestrator', { status: 503, error: 'orchestrator_unavailable', message: 'Try again.' }],
  ])('shows why the platform refused: %s', async (_name, refusal) => {
    platform.syncRefusal = refusal
    await start()
    confirmWith('Sync')
    await sync()
    expect(window.showErrorMessage).toHaveBeenCalledExactlyOnceWith(
      `The agents and skills were not synced. ${refusal.message}`,
    )
    expect([...context.savedState.keys()]).toEqual([])
  })
})
