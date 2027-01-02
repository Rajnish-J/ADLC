import { ComputerRequestSchema, EXTENSION_ID, signedInLinkFor, type ComputerRequest } from '@adlc/contracts'
import type { ExtensionContext } from 'vscode'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import manifest from '../package.json' with { type: 'json' }
import { activate, deactivate } from './extension.js'
import { gitHubAccount, startPlatform, TOKEN, WEB_URL } from './testing/platform.js'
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
  window.showQuickPick.mockReset().mockResolvedValue(undefined)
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
  await commands.executeCommand('adlc.signInWithToken')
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

describe('sign in with a token', () => {
  it('asks for the platform URL and the token, and connects', async () => {
    start()
    await shows('Sign in')
    expect(statusBarItem.command).toBe('adlc.signIn')
    answer(`${platform.url}/`, ` ${TOKEN} `)
    await commands.executeCommand('adlc.signInWithToken')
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
    await commands.executeCommand('adlc.signInWithToken')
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
    await commands.executeCommand('adlc.signInWithToken')
    expect(window.showErrorMessage).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('not valid'), 'Try again')
    // The address is filled in again.
    expect(window.showInputBox.mock.calls[2]![0]).toMatchObject({ value: platform.url })
    await shows('Connected')
  })

  it('stays signed out when the person gives up', async () => {
    start()
    answer(platform.url, 'sdlc_pat_wrong')
    await commands.executeCommand('adlc.signInWithToken')
    expect(context.secrets.values.size).toBe(0)
    await shows('Sign in')
  })
})

describe('sign in through the browser', () => {
  /** What the person sees in the browser, where they say yes. The link opens VS Code again. */
  const sayYes = async (code: string, { challenge, ...request }: ComputerRequest) => {
    platform.codes.set(code, challenge)
    await vscode.openLink(signedInLinkFor({ challenge, ...request }, code))
  }
  const openedPage = async () => {
    await vi.waitFor(() => expect(env.openExternal).toHaveBeenCalled())
    return new URL(String(env.openExternal.mock.lastCall![0]))
  }
  const requestOf = (page: URL) => ComputerRequestSchema.parse(Object.fromEntries(page.searchParams))
  const CODE = 'k'.repeat(43)
  const begin = async () => {
    answer(platform.url)
    const done = commands.executeCommand('adlc.signIn')
    return { done, page: await openedPage() }
  }

  it('asks in the web app and connects, without a token in any link', async () => {
    start()
    const { done, page } = await begin()
    expect(page.origin + page.pathname).toBe(`${WEB_URL}/connect`)
    expect(requestOf(page)).toMatchObject({ editor: 'vscode', window: '3' })
    await sayYes(CODE, requestOf(page))
    await done
    await shows('Connected')
    expect(window.showInputBox).toHaveBeenCalledOnce()
    expect(page.href).not.toContain('sdlc_pat_')
    expect(JSON.parse(context.secrets.values.get('adlc.credentials')!)).toMatchObject({ isOwn: true })
    // After a restart, years later, with nothing asked.
    vi.setSystemTime(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000)
    try {
      context = vscode.fakeContext(context.secrets)
      start()
      await shows('Connected')
      expect(window.showInputBox).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  /** Chooses the way with this label, and remembers what was offered. */
  const choose = (label: string) => {
    const offered: string[] = []
    window.showQuickPick.mockImplementationOnce(async (items) => {
      offered.push(...items.map((item) => item.label))
      return items.find((item) => item.label.includes(label))
    })
    return offered
  }

  it('offers GitHub and a token, and tells the web app that the person chose GitHub', async () => {
    platform.signIn = ['google', 'github']
    start()
    const offered = choose('GitHub')
    const { done, page } = await begin()
    expect(offered).toEqual([expect.stringContaining('Continue with GitHub'), expect.stringContaining('access token')])
    expect(requestOf(page).method).toBe('github')
    await sayYes(CODE, requestOf(page))
    await done
    await shows('Connected')
    expect(page.href).not.toMatch(/sdlc_pat_|github_pat_/)
  })

  it('takes a token without asking for the address again', async () => {
    platform.signIn = ['github']
    start()
    choose('access token')
    answer(platform.url, TOKEN)
    await commands.executeCommand('adlc.signIn')
    await shows('Connected')
    expect(window.showInputBox).toHaveBeenCalledTimes(2)
    expect(env.openExternal).not.toHaveBeenCalled()
  })

  it('offers the browser alone in dev mode, and no way that the server does not have', async () => {
    platform.signIn = ['dev']
    start()
    const offered = choose('browser')
    const { done, page } = await begin()
    expect(offered).toEqual([expect.stringContaining('in the browser'), expect.stringContaining('access token')])
    expect(requestOf(page).method).toBeUndefined()
    vscode.cancelProgress()
    await done
  })

  it('asks for a token at once when the server has nothing else for VS Code', async () => {
    platform.signIn = ['google']
    start()
    answer(platform.url, TOKEN)
    await commands.executeCommand('adlc.signIn')
    await shows('Connected')
    expect(window.showQuickPick).not.toHaveBeenCalled()
  })

  it('does nothing when the person closes the list', async () => {
    platform.signIn = ['github']
    start()
    answer(platform.url)
    await commands.executeCommand('adlc.signIn')
    expect(env.openExternal).not.toHaveBeenCalled()
    expect(window.showErrorMessage).not.toHaveBeenCalled()
    await shows('Sign in')
  })

  it('takes no code that this window did not ask for, and none twice', async () => {
    start()
    await vscode.openLink(`vscode://adlc.adlc-extension/signed-in?code=${CODE}&state=${CODE}`)
    expect(window.showWarningMessage).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('did not ask'))
    const { done, page } = await begin()
    await sayYes(CODE, { ...requestOf(page), state: 's'.repeat(43) })
    expect(window.showWarningMessage).toHaveBeenCalledTimes(2)
    await sayYes(CODE, requestOf(page))
    await done
    await sayYes(CODE, requestOf(page))
    expect(window.showWarningMessage).toHaveBeenCalledTimes(3)
    await shows('Connected')
  })

  it('stores nothing when the code is refused, and offers a token instead', async () => {
    start()
    const { done, page } = await begin()
    await sayYes(CODE, { ...requestOf(page), challenge: 'c'.repeat(43) })
    await done
    const choices = ['Try again', 'Paste a token']
    expect(window.showErrorMessage).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('used already'), ...choices)
    expect(context.secrets.values.size).toBe(0)
  })

  it('can be cancelled', async () => {
    start()
    const { done } = await begin()
    vscode.cancelProgress()
    await done
    expect(window.showErrorMessage).not.toHaveBeenCalled()
    await shows('Sign in')
  })

  it('leaves the list of the person clean when the computer signs in again', async () => {
    start()
    for (const code of ['a'.repeat(43), 'b'.repeat(43)]) {
      env.openExternal.mockClear()
      const { done, page } = await begin()
      await sayYes(code, requestOf(page))
      await done
    }
    await vi.waitFor(() => expect([...platform.tokens]).toEqual([TOKEN, `sdlc_pat_${'b'.repeat(43)}`]))
    await shows('Connected')
  })

  it('offers to sign in when somebody removed the computer', async () => {
    await signedIn()
    platform.tokens.clear()
    window.showWarningMessage.mockResolvedValueOnce('Sign in')
    window.showInputBox.mockClear()
    await commands.executeCommand('adlc.chooseMcpServers')
    // A second refusal says nothing more. A link would start the sign-in itself (open/open.test.ts).
    await commands.executeCommand('adlc.chooseMcpServers')
    await vi.waitFor(() => expect(window.showWarningMessage).toHaveBeenCalledWith(expect.any(String), 'Sign in'))
    await shows('Sign in again')
    await vi.waitFor(() => expect(window.showInputBox).toHaveBeenCalledOnce())
    expect(window.showWarningMessage).toHaveBeenCalledOnce()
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

describe('GitHub', () => {
  const GITHUB_TOKEN = `github_pat_${'x'.repeat(20)}`
  const pick = (label: string) =>
    window.showQuickPick.mockImplementationOnce(async (items) => items.find((item) => item.label.includes(label)))

  it('shows the connected account', async () => {
    platform.gitHub = gitHubAccount()
    await signedIn()
    await vi.waitFor(() => expect(statusBarItem.tooltip).toContain('GitHub: @octocat'))
  })

  it('takes a token for the platform, and keeps nothing of it', async () => {
    platform.gitHub = null
    await signedIn()
    await vi.waitFor(() => expect(statusBarItem.tooltip).toContain('GitHub: not connected'))
    pick('Paste')
    answer(` ${GITHUB_TOKEN} `)
    await commands.executeCommand('adlc.connectGitHub')
    expect(platform.gitHubTokens).toEqual([GITHUB_TOKEN])
    expect(statusBarItem.tooltip).toContain('GitHub: @octocat')
    const box = window.showInputBox.mock.lastCall![0]
    expect(box).toMatchObject({ password: true })
    expect(box!.validateInput!('ghp_classic')).toContain('github_pat_')
    const kept = [...context.secrets.values.values(), ...context.savedState]
    const shown = [window.showInformationMessage, window.showErrorMessage].flatMap((show) => show.mock.calls)
    expect(JSON.stringify([kept, shown, statusBarItem.tooltip])).not.toContain(GITHUB_TOKEN)
  })

  it('shows what the person changed in the web app', async () => {
    platform.gitHub = null
    await signedIn()
    await vi.waitFor(() => expect(statusBarItem.tooltip).toContain('GitHub: not connected'))
    platform.gitHub = gitHubAccount({ login: 'ada' })
    platform.tell({ type: 'account.changed' })
    await vi.waitFor(() => expect(statusBarItem.tooltip).toContain('GitHub: @ada'))
  })

  it('says why a token was not taken', async () => {
    platform.gitHub = null
    await signedIn()
    pick('Paste')
    answer(`${GITHUB_TOKEN}bad`)
    await commands.executeCommand('adlc.connectGitHub')
    expect(window.showErrorMessage).toHaveBeenCalledExactlyOnceWith(
      'Could not connect GitHub. GitHub does not know it.',
    )
  })

  it('opens the account page', async () => {
    await signedIn()
    pick('in the browser')
    await commands.executeCommand('adlc.connectGitHub')
    expect(String(env.openExternal.mock.lastCall![0])).toBe(`${WEB_URL}/account`)
  })

  it('says nothing about GitHub when the server is older', async () => {
    await signedIn()
    await vi.waitFor(() =>
      expect(platform.requests.some(({ path }) => path.endsWith('/me/github-authorization'))).toBe(true),
    )
    expect(statusBarItem.tooltip).not.toContain('GitHub')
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
