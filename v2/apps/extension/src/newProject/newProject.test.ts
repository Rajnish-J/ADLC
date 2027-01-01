// The command from the first question to the last, with real git. A folder on this computer stands in for GitHub.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { ExtensionContext } from 'vscode'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { activate } from '../extension.js'
import { CREDENTIALS_KEY } from '../platform/credentials.js'
import { projectWith, startPlatform, TOKEN, WEB_URL } from '../testing/platform.js'
import * as vscode from '../testing/vscode.js'

const { window, commands } = vscode
const ADDRESS = 'https://github.com/acme/shop'

let root: string
let folder: string
let platform: Awaited<ReturnType<typeof startPlatform>>
let context: ReturnType<typeof vscode.fakeContext>
const opened = vi.fn()

const git = (at: string, ...args: string[]) => execFileSync('git', args, { cwd: at, encoding: 'utf8' }).trim()

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'adlc-command-'))
  folder = join(root, 'shop')
  await mkdir(folder)
  git(root, 'init', '--quiet', '--bare', 'github/acme/shop')
  // git goes to the folder when it is told to go to GitHub.
  const settings = {
    [`url.${pathToFileURL(join(root, 'github')).href}/.insteadOf`]: 'https://github.com/',
    'user.name': 'Ada',
    'user.email': 'ada@example.com',
  }
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(root, 'none'))
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_COUNT', String(Object.keys(settings).length))
  Object.entries(settings).forEach(([key, value], i) => {
    vi.stubEnv(`GIT_CONFIG_KEY_${i}`, key)
    vi.stubEnv(`GIT_CONFIG_VALUE_${i}`, value)
  })

  platform = await startPlatform()
  platform.projects = [projectWith('DEMO', 'Demo shop', 'owner')]
  const secrets = new vscode.FakeSecrets()
  await secrets.store(CREDENTIALS_KEY, JSON.stringify({ url: platform.url, webUrl: WEB_URL, token: TOKEN }))
  context = vscode.fakeContext(secrets)
  context.extensionPath = fileURLToPath(new URL('../..', import.meta.url))
  vscode.git.branch = 'main'
  vscode.otherCommands.set('vscode.openFolder', opened)
  activate(context as unknown as ExtensionContext)
})
afterEach(async () => {
  for (const item of context.subscriptions) void item.dispose()
  await platform.close()
  vi.unstubAllEnvs()
  for (const ask of [window.showInputBox, window.showErrorMessage, window.showInformationMessage]) {
    ask.mockReset().mockResolvedValue(undefined)
  }
  window.showWarningMessage.mockReset().mockResolvedValue(undefined)
  window.showQuickPick.mockReset().mockResolvedValue(undefined)
  window.showOpenDialog.mockReset().mockResolvedValue(undefined)
  vscode.otherCommands.delete('vscode.openFolder')
  opened.mockReset()
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

/** Chooses the project, the template and the folder. */
function choose(template = 'Blank', devcontainer = 'No') {
  for (const label of ['DEMO', template, devcontainer]) {
    window.showQuickPick.mockImplementationOnce(async (items) => items.find((item) => item.label === label))
  }
  window.showOpenDialog.mockResolvedValueOnce([vscode.Uri.file(folder)])
}
const run = () => commands.executeCommand('adlc.newProject')
const remote = () => join(root, 'github/acme/shop')
const branches = () => git(remote(), 'branch', '--list', '--format=%(refname:short)')
const linked = () => platform.requests.filter(({ method, path }) => method === 'POST' && path.endsWith('/repository'))

it('writes the template, makes the first commit, and opens the folder', async () => {
  choose('FastAPI', 'Yes')
  window.showInformationMessage.mockResolvedValueOnce('Open in a new window')
  await run()
  expect(git(folder, 'log', '--format=%s by %an', 'main')).toBe('Start from the FastAPI template by Ada')
  expect(git(folder, 'status', '--porcelain')).toBe('')
  expect(git(folder, 'ls-files')).toContain('.devcontainer/devcontainer.json')
  expect(git(folder, 'show', 'HEAD:pyproject.toml')).toContain('name = "demo-shop-api"')
  expect(git(folder, 'remote')).toBe('')
  expect(opened).toHaveBeenCalledWith(expect.objectContaining({ fsPath: folder }), { forceNewWindow: true })
  expect(linked()).toEqual([])
})

it('refuses a folder with something in it', async () => {
  await writeFile(join(folder, 'notes.txt'), 'mine')
  choose()
  await run()
  expect(window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('not empty, so nothing was written'))
  expect(await readdir(folder)).toEqual(['notes.txt'])
})

it('keeps the files when git does not know the person, and says what to do', async () => {
  vi.stubEnv('GIT_CONFIG_COUNT', '1')
  vi.stubEnv('GIT_CONFIG_KEY_0', 'user.useConfigOnly')
  vi.stubEnv('GIT_CONFIG_VALUE_0', 'true')
  choose()
  await run()
  expect(window.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('git does not know your name yet'))
  expect(existsSync(join(folder, 'README.md'))).toBe(true)
  // There is nothing to push.
  expect(window.showInputBox).not.toHaveBeenCalled()
})

it('pushes to an empty repository after a yes that names it, and links it', async () => {
  choose()
  window.showInputBox.mockResolvedValueOnce(ADDRESS)
  window.showWarningMessage.mockResolvedValueOnce('Push and link')
  await run()
  const [question, options, ...choices] = window.showWarningMessage.mock.calls[0]!
  expect(question).toBe('Push to acme/shop at GitHub?')
  expect(options).toMatchObject({ modal: true, detail: expect.stringContaining('project DEMO') })
  expect(choices).toEqual(['Push and link', 'Push'])
  expect(branches()).toBe('main')
  expect(git(folder, 'rev-parse', '@{upstream}')).toBe(git(folder, 'rev-parse', 'HEAD'))
  expect(linked()).toHaveLength(1)
})

it('pushes nothing after a no', async () => {
  choose()
  window.showInputBox.mockResolvedValueOnce(ADDRESS)
  await run()
  expect(branches()).toBe('')
  expect(git(folder, 'remote')).toBe('')
})

it('offers to link only to somebody who may', async () => {
  platform.projects = [projectWith('DEMO', 'Demo', 'developer')]
  choose()
  window.showInputBox.mockResolvedValueOnce(ADDRESS)
  window.showWarningMessage.mockResolvedValueOnce('Push')
  await run()
  expect(window.showWarningMessage.mock.calls[0]!.slice(2)).toEqual(['Push'])
  expect(branches()).toBe('main')
  expect(linked()).toEqual([])
})

it('never pushes to a repository with commits, on whatever branch', async () => {
  const other = join(root, 'other')
  git(root, 'clone', '--quiet', remote(), 'other')
  git(other, 'commit', '--quiet', '--allow-empty', '-m', 'Theirs')
  git(other, 'push', '--quiet', 'origin', 'HEAD:work')
  choose()
  window.showInputBox.mockResolvedValueOnce(ADDRESS)
  await run()
  expect(window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('acme/shop is not empty'), 'Try again')
  expect(window.showWarningMessage).not.toHaveBeenCalled()
  expect(branches()).toBe('work')
})

it('keeps the project when the push fails, and can try again', async () => {
  choose()
  await writeFile(join(remote(), 'hooks/pre-receive'), '#!/bin/sh\necho "not today" >&2\nexit 1\n', { mode: 0o755 })
  window.showInputBox.mockResolvedValue(ADDRESS)
  window.showWarningMessage.mockResolvedValue('Push')
  window.showErrorMessage.mockImplementationOnce(async () => {
    await rm(join(remote(), 'hooks/pre-receive'))
    return 'Try again'
  })
  await run()
  expect(window.showErrorMessage).toHaveBeenCalledTimes(1)
  const [message] = window.showErrorMessage.mock.calls[0]!
  expect(message).toContain('The push to acme/shop failed')
  expect(message).toContain(folder)
  expect(message).toContain('git push -u origin main')
  expect(branches()).toBe('main')
})
