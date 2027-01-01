// The extension as one person uses it in one go (#236): sign in, a new project, a story from a link, a change in the chat,
// and a run of the coding agent of ADLC up to the branch that a pull request needs. With real git and real folders. A
// folder stands in for GitHub, and a script for the model. Each part has tests of its own with the details.
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ADLC_HARNESS, ComputerRequestSchema, openLinkFor, signedInLinkFor } from '@adlc/contracts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { agentWith, script, type Said } from './testing/agent.js'
import { tempFolder, type TempFolder } from './testing/folder.js'
import { ME, projectWith, storyWith, WEB_URL } from './testing/platform.js'
import { FakeRun } from './testing/runs.js'
import { openWindow } from './testing/session.js'
import * as vscode from './testing/vscode.js'

const { window, commands, env } = vscode
let here: Awaited<ReturnType<typeof openWindow>>
let code: TempFolder
let gitHub: TempFolder

beforeEach(async () => {
  here = await openWindow(fileURLToPath(new URL('..', import.meta.url)))
  code = await tempFolder()
  gitHub = await tempFolder()
  execFileSync('git', ['init', '--quiet', '--bare', 'acme/shop'], { cwd: gitHub.root })
  // git goes to the folder when it is told to go to GitHub.
  const settings = {
    [`url.${pathToFileURL(gitHub.root).href}/.insteadOf`]: 'https://github.com/',
    'user.name': 'Ada',
    'user.email': 'ada@example.com',
    'core.autocrlf': 'false',
  }
  vi.stubEnv('GIT_CONFIG_COUNT', String(Object.keys(settings).length))
  Object.entries(settings).forEach(([key, value], i) => {
    vi.stubEnv(`GIT_CONFIG_KEY_${i}`, key)
    vi.stubEnv(`GIT_CONFIG_VALUE_${i}`, value)
  })
})
afterEach(async () => {
  await here.close()
  await code.remove()
  await gitHub.remove()
  vi.unstubAllEnvs()
  window.showOpenDialog.mockReset().mockResolvedValue(undefined)
})

const connected = () => vi.waitFor(() => expect(vscode.statusBarItem.text).toContain('Connected'))

it('goes from the first sign-in to a branch for a pull request', async () => {
  const { platform } = here
  const ofComputer = here.context.savedState
  const opened: string[] = []
  vscode.otherCommands.set('vscode.openFolder', (uri: vscode.FakeUri) => void opened.push(uri.fsPath))
  vscode.installed.clear()
  platform.projects = [projectWith('DEMO', 'Demo shop', 'owner')]
  platform.projects[0]!.project.settings = { codeToAi: true }
  platform.stories = [storyWith(12, 'Greet by name', { assignee: ME.user })]
  platform.agents = [agentWith('builder', ['read_files', 'edit_files', 'run_commands'])]

  // Signs in with a yes in the browser. After a restart nobody is asked again.
  here.context.secrets.values.clear()
  here.start()
  window.showInputBox.mockResolvedValueOnce(platform.url)
  const signedIn = commands.executeCommand('adlc.signIn')
  await vi.waitFor(() => expect(env.openExternal).toHaveBeenCalled())
  const page = new URL(String(env.openExternal.mock.lastCall![0]))
  const request = ComputerRequestSchema.parse(Object.fromEntries(page.searchParams))
  const answer = 'k'.repeat(43)
  platform.codes.set(answer, request.challenge)
  await vscode.openLink(signedInLinkFor(request, answer))
  await signedIn
  await here.reopenIn(here.folder.root, ofComputer)
  await connected()
  expect(env.openExternal).toHaveBeenCalledOnce()

  // A new project from a template, pushed to an empty repository and linked.
  for (const label of ['DEMO', 'Blank', 'No']) {
    window.showQuickPick.mockImplementationOnce(async (items) => items.find((item) => item.label === label))
  }
  window.showOpenDialog.mockResolvedValueOnce([vscode.Uri.file(code.root)])
  window.showInputBox.mockResolvedValueOnce('https://github.com/acme/shop')
  here.reply('Push to acme/shop', 'Push and link')
  await commands.executeCommand('adlc.newProject')
  expect(platform.repository).toBe('acme/shop')

  // A link to the story finds the folder, which the person gives once, and shows the story in its window.
  here.reply('Where is the code of DEMO', 'Choose the folder')
  window.showOpenDialog.mockResolvedValueOnce([vscode.Uri.file(code.root)])
  await vscode.openLink(openLinkFor(WEB_URL, { project: 'DEMO', story: 12 }))
  expect(opened).toEqual([code.root])
  await here.reopenIn(code.root, ofComputer)
  await here.says('DEMO-12 is open.')
  expect(window.showTextDocument.mock.lastCall![0].getText()).toContain('DEMO-12  Greet by name')

  // A change in the chat, after a yes.
  const write = (content: string): Said => [['write_file', { path: 'hello.txt', content }]]
  let model = script(write('Hello\n'), 'It says hello.')
  platform.onAgent = (input) => model.answer(input)
  here.reply('hello.txt?', 'Allow')
  const said: string[] = []
  const stream = { markdown: (text: string) => void said.push(text), progress: () => {}, button: () => {} }
  const token = { isCancellationRequested: false, onCancellationRequested: new vscode.EventEmitter<void>().event }
  const chat = vscode.chatParticipants.get('adlc.assistant')!
  await chat({ prompt: 'Say hello', command: 'code' }, { history: [] }, stream, token)
  expect([said.join(''), await code.read('hello.txt')]).toEqual(['It says hello.', 'Hello\n'])

  // The story as a run. The agent commits on a branch, after a yes to each exact command. It can never push.
  const command = (text: string): Said => [['run_command', { command: text }]]
  model = script(
    'Greet by name, on a branch.',
    command('git switch --quiet -c feat/greet'),
    [['edit_file', { path: 'hello.txt', old_string: 'Hello', new_string: 'Hello Ada' }]],
    command('git add hello.txt'),
    command('git commit --quiet -m Greet'),
    command('git push --quiet origin feat/greet'),
    'It greets by name.',
  )
  const run = new FakeRun([{ harness: ADLC_HARNESS }], { storyId: platform.stories[0]!.id })
  platform.onStart = () => run
  here.reply('hello.txt?', 'Allow')
  for (let i = 0; i < 3; i++) here.reply('Run this command', 'Run')
  here.reply('DEMO-12 in ADLC', 'Start')
  platform.runs = [run]
  await vscode.openLink(openLinkFor(WEB_URL, { project: 'DEMO', run: run.run.id }))
  await here.says('DEMO-12 is complete')
  expect(JSON.stringify(model.asked.at(-1))).toContain('This command is refused: git push')
  expect(run.submitted.at(-1)!.input).toMatchObject({ output: 'It greets by name.', changedFiles: ['hello.txt'] })

  // What the page of the run needs for "Open pull request": the platform knows the branch, and the person pushes it.
  await vi.waitFor(() => expect(platform.changes.at(-1)).toMatchObject({ branch: 'feat/greet' }))
  code.git('push', '--quiet', 'origin', 'feat/greet')
  const atGitHub = (...args: string[]) =>
    execFileSync('git', args, { cwd: gitHub.at('acme/shop'), encoding: 'utf8' }).trim()
  expect(atGitHub('show', 'feat/greet:hello.txt')).toBe('Hello Ada')
  expect(atGitHub('log', '--format=%s', 'feat/greet')).toBe('Greet\nStart from the Blank template')
})
