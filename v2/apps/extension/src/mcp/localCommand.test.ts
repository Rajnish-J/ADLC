// The command that tests a local MCP server, in VS Code.
import type { ExtensionContext } from 'vscode'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { activate, deactivate } from '../extension.js'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { startPlatform, TOKEN } from '../testing/platform.js'
import { stdioServer } from '../testing/stdioServer.js'
import * as vscode from '../testing/vscode.js'

const { window, commands, statusBarItem } = vscode
let platform: Awaited<ReturnType<typeof startPlatform>>
let context: ReturnType<typeof vscode.fakeContext>
let folder: TempFolder
let fake: Awaited<ReturnType<typeof stdioServer>>

beforeEach(async () => {
  platform = await startPlatform()
  folder = await tempFolder()
  fake = await stdioServer(folder)
  vscode.openRealFolder('work', folder.root)
  context = vscode.fakeContext()
  activate(context as unknown as ExtensionContext)
  window.showInputBox.mockResolvedValueOnce(platform.url).mockResolvedValueOnce(TOKEN)
  await commands.executeCommand('adlc.signInWithToken')
  await vi.waitFor(() => expect(statusBarItem.text).toContain('Connected'))
  window.showQuickPick.mockImplementation(async (items) => items[0])
  window.showInformationMessage.mockClear()
})
afterEach(async () => {
  for (const item of context.subscriptions) item.dispose()
  await deactivate()
  vscode.openFolders()
  vscode.workspace.isTrusted = true
  await platform.close()
  await folder.remove()
  vi.clearAllMocks()
  window.showInputBox.mockReset().mockResolvedValue(undefined)
  window.showWarningMessage.mockReset().mockResolvedValue(undefined)
  window.showErrorMessage.mockReset().mockResolvedValue(undefined)
  window.showQuickPick.mockReset().mockResolvedValue(undefined)
})

const test = () => commands.executeCommand('adlc.testMcpServer')
const lastInformation = () => window.showInformationMessage.mock.calls.at(-1)?.[0]

it('shows the command, starts it after a yes, and names its tools', async () => {
  platform.mcpServers = [
    fake.definition({ id: '3f0f3c58-6a3c-4e0b-9d5c-0a4d1a700903', transport: 'http', command: null, name: 'Remote' }),
    fake.definition({ id: '3f0f3c58-6a3c-4e0b-9d5c-0a4d1a700904', enabled: false, name: 'Off' }),
    fake.definition(),
  ]
  window.showWarningMessage.mockResolvedValue('Start')
  await test()
  expect(window.showQuickPick.mock.calls[0]![0].map(({ label }) => label)).toEqual(['Local'])
  const [question, options] = window.showWarningMessage.mock.calls[0]!
  expect(question).toBe('Start the MCP server "Local"?')
  expect(options).toMatchObject({ modal: true, detail: expect.stringContaining('server.cjs') as string })
  expect(lastInformation()).toBe('Local works. It has these tools: say.')
})

it('starts nothing after a no, or in a folder that is not trusted', async () => {
  platform.mcpServers = [fake.definition()]
  await test()
  expect(window.showErrorMessage.mock.calls.at(-1)![0]).toContain('You did not agree')
  vscode.workspace.isTrusted = false
  window.showWarningMessage.mockClear()
  await test()
  expect(window.showErrorMessage.mock.calls.at(-1)![0]).toContain('only in a folder that you trust')
  expect(window.showWarningMessage).not.toHaveBeenCalled()
  expect(fake.starts()).toEqual([])
})

it('asks for the values again when the server does not take them', async () => {
  platform.mcpServers = [fake.definition({ envNames: ['MADE_UP_TOKEN'] }, 'fail')]
  window.showWarningMessage.mockResolvedValue('Start')
  window.showInputBox.mockResolvedValueOnce('made-up-first').mockResolvedValueOnce('made-up-second')
  window.showErrorMessage.mockResolvedValueOnce('Enter values again')
  await test()
  expect(fake.starts().map(({ env }) => env.MADE_UP_TOKEN)).toEqual(['made-up-first', 'made-up-second'])
  expect(JSON.stringify([...context.savedState])).not.toContain('made-up')
  expect(JSON.stringify(window.showErrorMessage.mock.calls)).not.toContain('made-up')
})

it('says when there is none', async () => {
  await test()
  expect(lastInformation()).toBe('Your organization has no local MCP server.')
})
