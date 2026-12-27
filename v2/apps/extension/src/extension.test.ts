import { EXTENSION_ID } from '@adlc/contracts'
import type { ExtensionContext } from 'vscode'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import manifest from '../package.json' with { type: 'json' }
import { activate, deactivate } from './extension.js'
import { startPlatform, TOKEN, WEB_URL } from './testing/platform.js'
import * as vscode from './testing/vscode.js'

let platform: Awaited<ReturnType<typeof startPlatform>>
let context: ReturnType<typeof vscode.fakeContext>
const { window, commands, env, statusBarItem } = vscode

beforeEach(async () => {
  platform = await startPlatform()
  context = vscode.fakeContext()
})
afterEach(async () => {
  for (const { dispose } of context.subscriptions.map((item) => ({ dispose: () => item.dispose() }))) dispose()
  await platform.close()
  vi.clearAllMocks()
  // Answers a test did not use.
  window.showInputBox.mockReset().mockResolvedValue(undefined)
  window.showErrorMessage.mockReset().mockResolvedValue(undefined)
  window.showInformationMessage.mockReset().mockResolvedValue(undefined)
})

const start = () => activate(context as unknown as ExtensionContext)
const shows = (text: string) => vi.waitFor(() => expect(statusBarItem.text).toContain(`ADLC: ${text}`))
const answer = (...answers: (string | undefined)[]) => {
  for (const value of answers) window.showInputBox.mockResolvedValueOnce(value)
}
async function signedIn() {
  start()
  answer(platform.url, TOKEN)
  await commands.executeCommand('adlc.signIn')
  await shows('Connected')
}

it('activates and deactivates', () => {
  expect(start()).toEqual({ platform: 'ADLC' })
  expect(() => deactivate()).not.toThrow()
})

it('registers every command of the manifest, and no other', () => {
  start()
  const contributed = manifest.contributes.commands.map(({ command }) => command)
  expect(vscode.registeredCommands().sort()).toEqual([...contributed].sort())
})

it('registers the view, the chat and the server of the manifest, and has the id that links use', () => {
  start()
  const { views, chatParticipants, mcpServerDefinitionProviders } = manifest.contributes
  expect([...vscode.treeProviders.keys()].sort()).toEqual(views.adlc.map(({ id }) => id).sort())
  expect([...vscode.chatParticipants.keys()]).toEqual(chatParticipants.map(({ id }) => id))
  expect([...vscode.mcpProviders.keys()]).toEqual(mcpServerDefinitionProviders.map(({ id }) => id))
  expect(`${manifest.publisher}.${manifest.name}`).toBe(EXTENSION_ID)
})

describe('sign in', () => {
  it('asks for the platform URL and the token, and connects', async () => {
    start()
    await shows('Sign in')
    expect(statusBarItem.command).toBe('adlc.signIn')
    answer(`${platform.url}/`, ` ${TOKEN} `)
    await commands.executeCommand('adlc.signIn')
    await shows('Connected')
    expect(statusBarItem.tooltip).toContain('Ada')
    const [url, token] = window.showInputBox.mock.calls.map(([options]) => options)
    expect(url).toMatchObject({ value: 'http://127.0.0.1:4000' })
    expect(url!.validateInput!('http://example.com')).toContain('https')
    expect(url!.validateInput!('https://example.com')).toBeUndefined()
    expect(token).toMatchObject({ password: true })
    expect(token).not.toHaveProperty('value')
  })

  it('keeps the token in secret storage and nowhere else', async () => {
    await signedIn()
    expect([...context.secrets.values.values()].join()).toContain(TOKEN)
    expect(JSON.stringify([...context.savedState])).not.toContain(TOKEN)
    const shown = [window.showInformationMessage, window.showErrorMessage].flatMap((show) => show.mock.calls)
    expect(JSON.stringify([shown, statusBarItem.text, statusBarItem.tooltip])).not.toContain(TOKEN)
  })

  it('is remembered by the next window', async () => {
    await signedIn()
    context = vscode.fakeContext(context.secrets)
    start()
    await shows('Connected')
  })

  it.each([
    ['the URL', [undefined]],
    ['the token', ['http://127.0.0.1:4000', undefined]],
  ])('does nothing when the person closes the box for %s', async (_name, answers) => {
    start()
    answer(...answers)
    await commands.executeCommand('adlc.signIn')
    expect(window.showInputBox).toHaveBeenCalledTimes(answers.length)
    expect(context.secrets.values.size).toBe(0)
    await shows('Sign in')
  })

  it('explains a refused token, stores nothing and lets the person try again', async () => {
    start()
    answer(platform.url, 'sdlc_pat_wrong', platform.url, TOKEN)
    window.showErrorMessage.mockImplementationOnce(async () => {
      expect(context.secrets.values.size).toBe(0)
      return 'Try again'
    })
    await commands.executeCommand('adlc.signIn')
    expect(window.showErrorMessage).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('not valid'), 'Try again')
    // The address is filled in again.
    expect(window.showInputBox.mock.calls[2]![0]).toMatchObject({ value: platform.url })
    await shows('Connected')
  })

  it('stays signed out when the person gives up', async () => {
    start()
    answer(platform.url, 'sdlc_pat_wrong')
    await commands.executeCommand('adlc.signIn')
    expect(context.secrets.values.size).toBe(0)
    await shows('Sign in')
  })
})

describe('sign out', () => {
  it('revokes the token, forgets it and fills in the address next time', async () => {
    await signedIn()
    await commands.executeCommand('adlc.signOut')
    expect(platform.tokens.size).toBe(0)
    expect(context.secrets.values.size).toBe(0)
    await shows('Sign in')
    window.showInputBox.mockClear()
    await commands.executeCommand('adlc.signIn')
    expect(window.showInputBox.mock.calls[0]![0]).toMatchObject({ value: platform.url })
  })

  it('warns that the token still works when the platform cannot be reached', async () => {
    await signedIn()
    platform.isDown = true
    await commands.executeCommand('adlc.signOut')
    expect(window.showWarningMessage).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('still works'))
    expect(context.secrets.values.size).toBe(0)
    await shows('Sign in')
  })

  it('says so when nobody is signed in', async () => {
    start()
    await commands.executeCommand('adlc.signOut')
    expect(window.showInformationMessage).toHaveBeenCalledWith(expect.stringContaining('not signed in'))
    expect(platform.requests).toEqual([])
  })
})

describe('open web', () => {
  it('opens the address the platform gave', async () => {
    await signedIn()
    await commands.executeCommand('adlc.openWeb')
    expect(String((env.openExternal.mock.calls as unknown[][])[0]![0])).toBe(WEB_URL)
  })

  it('works as the first thing a new window does', async () => {
    await signedIn()
    context = vscode.fakeContext(context.secrets)
    start()
    await commands.executeCommand('adlc.openWeb')
    expect(env.openExternal).toHaveBeenCalledOnce()
  })

  it('offers to sign in when nobody is', async () => {
    start()
    window.showInformationMessage.mockResolvedValueOnce('Sign in')
    await commands.executeCommand('adlc.openWeb')
    expect(env.openExternal).not.toHaveBeenCalled()
    expect(window.showInputBox).toHaveBeenCalledOnce()
  })
})

it('notices a lost platform and its return when the window gets the focus', async () => {
  context.secrets.values.set('adlc.credentials', JSON.stringify({ url: platform.url, webUrl: WEB_URL, token: TOKEN }))
  platform.isDown = true
  start()
  await shows('Offline')
  expect(statusBarItem.tooltip).toContain('The database is away.')
  platform.isDown = false
  vscode.setFocused(false)
  vscode.setFocused(true)
  await shows('Connected')
})
