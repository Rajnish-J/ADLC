// `@adlc /code`: the coding agent in the chat, without a run.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { script, serverWith, type Said } from '../testing/agent.js'
import { projectWith } from '../testing/platform.js'
import { FakeRun, uuid } from '../testing/runs.js'
import { openWindow } from '../testing/session.js'
import * as vscode from '../testing/vscode.js'

let here: Awaited<ReturnType<typeof openWindow>>
beforeEach(async () => {
  here = await openWindow()
  vscode.installed.clear()
  here.platform.projects[0]!.project.settings = { codeToAi: true }
  await here.folder.write('login.txt', 'broken\n')
})
afterEach(() => here.close())

interface Result {
  metadata?: { codingSession?: string }
  errorDetails?: { message: string }
}
const cancel = new vscode.EventEmitter<void>()

async function code(prompt: string, after?: Result) {
  const shown: string[] = []
  const stream = {
    markdown: (text: string) => void shown.push(text),
    progress: (text: string) => void shown.push(`(${text})`),
    button: () => {},
  }
  const history = after ? [{ prompt: 'before' }, { response: [], result: after }] : []
  const token = { isCancellationRequested: false, onCancellationRequested: cancel.event }
  const answer = vscode.chatParticipants.get('adlc.assistant')!
  const result = (await answer({ prompt, command: 'code' }, { history }, stream, token)) as Result
  return { text: shown.join(''), result }
}
async function open(...lines: Said[]) {
  const model = script(...lines)
  here.platform.onAgent = (input) => model.answer(input)
  here.start()
  await vi.waitFor(() => expect(vscode.statusBarItem.text).toContain('Connected'))
  return model
}
const EDIT: Said = [['edit_file', { path: 'login.txt', old_string: 'broken', new_string: 'fixed' }]]
const answers = ({ asked }: Awaited<ReturnType<typeof open>>) =>
  asked.at(-1)!.messages.flatMap((message) => (message.role === 'tool' ? [message.content] : []))

it('changes the code after a yes, goes on with the conversation, and reports nothing', async () => {
  const model = await open(EDIT, 'Fixed it.', 'The word.')
  here.reply('login.txt?', 'Allow')
  const first = await code('Fix the login')
  expect(first.text).toMatch(/^\(Edit .*login\.txt.*\)Fixed it\.$/)
  expect(await here.folder.read('login.txt')).toBe('fixed\n')
  expect((await code('What was wrong?', first.result)).text).toBe('The word.')
  expect(model.asked[2]!.messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'user'])
  const sent = here.platform.requests.filter(({ method }) => method !== 'GET').map(({ path }) => path)
  expect(sent.filter((path) => !/\/coding-agent\/answers$|\/harness-windows\/|\/running$/.test(path))).toEqual([])
  expect(here.folder.exists('.adlc')).toBe(false)
})

it('changes nothing without a yes', async () => {
  const model = await open(EDIT, 'Then not.')
  here.reply('login.txt?', undefined)
  expect((await code('Fix the login')).text).toContain('The person said no')
  expect(answers(model)).toEqual([expect.stringContaining('The person said no')])
  expect(await here.folder.read('login.txt')).toBe('broken\n')
})

it('asks for a command word for word, and once when the person says always', async () => {
  const run: Said = [['run_command', { command: 'node -v' }]]
  await open(run, run, 'Done.')
  here.reply('Run this command', 'Run, and do not ask again for this command')
  await code('Which version?')
  const asked = here.shown.filter(([message]) => message.startsWith('Run this command'))
  expect(asked).toHaveLength(1)
  expect(asked[0]![1]).toMatchObject({ modal: true, detail: expect.stringMatching(/^node -v\n/) as string })
})

it('keeps the rules of the project, but not where a file is excepted', async () => {
  here.platform.rules = [{ id: uuid(801), kind: 'protected_paths', effect: 'block', paths: ['login.txt', 'keys.txt'] }]
  const day = 86_400_000
  const exception = (path: string, until: number) => ({
    ...{ id: uuid(802), ruleId: uuid(801), kind: 'protected_paths' as const, path, fingerprint: null, reason: 'Once' },
    ...{ createdBy: null, createdAt: new Date().toISOString(), endedAt: null },
    expiresAt: new Date(Date.now() + until).toISOString(),
  })
  here.platform.exceptions = [exception('login.txt', day), exception('keys.txt', -day)]
  const model = await open(EDIT, [['write_file', { path: 'keys.txt', content: 'x' }]], 'Done.')
  here.reply('login.txt?', 'Allow')
  await code('Fix both')
  expect(await here.folder.read('login.txt')).toBe('fixed\n')
  expect(answers(model)[1]).toContain('A rule of the project forbids this')
  expect(here.folder.exists('keys.txt')).toBe(false)
})

describe('before it starts', () => {
  it('says what is missing', async () => {
    await open()
    expect((await code('  ')).text).toContain('Say what should be done')
    here.platform.projects[0]!.project.settings = {}
    expect((await code('Fix it')).result.errorDetails!.message).toContain('does not allow that code goes')
    here.platform.projects = []
    expect((await code('Fix it')).text).toBe('You are not a member of a project yet.')
    here.platform.projects = [projectWith('DEMO', 'Demo', 'viewer')]
    expect((await code('Fix it')).result.errorDetails!.message).toContain('Your role in DEMO')
    vscode.openFolders()
    expect((await code('Fix it')).result.errorDetails!.message).toContain('Open a folder first')
  })

  it('waits for a run that is at work in the folder', async () => {
    vscode.installed.add('anthropic.claude-code')
    here.platform.runs.unshift(new FakeRun([{ harness: 'claude-code' }], { storyId: here.platform.stories[0]!.id }))
    here.reply('Start DEMO-12', 'Start')
    const model = await open()
    await vi.waitFor(() => expect(here.opened).toHaveLength(1))
    expect((await code('Fix it')).text).toContain('is at work in this folder')
    expect(model.asked).toEqual([])
  })
})

it('begins a new conversation after a restart, and says so', async () => {
  const model = await open('Hello.', 'Hello again.')
  const { result } = await code('Hi')
  await here.restart()
  await vi.waitFor(() => expect(vscode.statusBarItem.text).toContain('Connected'))
  const second = await code('Go on', result)
  expect(second.text).toBe('_VS Code was restarted, so this is a new conversation._\n\nHello again.')
  expect(second.result.metadata!.codingSession).not.toBe(result.metadata!.codingSession)
  expect(model.asked[1]!.messages).toHaveLength(1)
})

it('can go on after a failure and after the person stopped it', async () => {
  const model = await open()
  here.platform.onAgent = () => [{ type: 'error', error: 'provider_failed', message: 'The provider is away.' }]
  const failed = await code('Fix it')
  expect(failed.result).toMatchObject({ errorDetails: { message: 'The provider is away.' } })
  here.platform.onAgent = (input) => model.answer(input)
  model.lines.push([['run_command', { command: 'node -v' }]])
  vscode.window.showWarningMessage.mockImplementationOnce(() => {
    cancel.fire()
    return new Promise(() => {})
  })
  const stopped = await code('Try again', failed.result)
  expect(stopped.result.errorDetails).toBeUndefined()
  expect((await code('Go on', stopped.result)).text).toBe('Done.')
  expect(model.asked.at(-1)!.messages.map(({ role }) => role)).toEqual([...['user', 'assistant', 'tool', 'user']])
})

it('has the MCP servers that the person chose', async () => {
  const [tracker, other] = [serverWith(810, 'Tracker'), serverWith(811, 'Other')]
  here.platform.mcpServers = [tracker, other, serverWith(812, 'Off', { enabled: false })]
  const find = { name: 'mcp__tracker__find', tool: 'find', label: 'Find', description: '', readOnly: true }
  here.platform.agentServers = [
    { id: tracker.id, name: 'Tracker', problem: null, tools: [{ ...find, parameters: { type: 'object' } }] },
    { id: other.id, name: 'Other', problem: 'It is away.', tools: [] },
  ]
  const model = await open()
  await code('Hi')
  expect(model.asked[0]!.tools.some(({ name }) => name.startsWith('mcp__'))).toBe(false)
  vscode.window.showQuickPick.mockImplementationOnce((async (items: vscode.PickItem[]) => {
    expect(items.map(({ label }) => label)).toEqual(['Tracker', 'Other'])
    return items
  }) as never)
  await vscode.commands.executeCommand('adlc.chooseMcpServers')
  model.lines.push([['mcp__tracker__find', { q: 1 }]])
  expect((await code('Look')).text).toBe('_Other: It is away\\._\n\n(Find on Tracker)Done.')
  expect(here.platform.agentCalls).toEqual([{ server: tracker.id, tool: 'find', arguments: { q: 1 } }])
  expect(model.asked[1]!.system).toContain('these MCP servers: Tracker.')
})
