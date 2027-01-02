import { describe, expect, it } from 'vitest'
import { ComputerNameSchema, signedInLinkFor, signInPageFor, ComputerRequestSchema } from './computerSignIns.js'
import { PlatformSchema, SignInPlaceSchema } from './platform.js'

const key = (letter: string) => letter.repeat(43)
const request = { name: 'Ada & co #1', challenge: key('c'), state: key('s'), editor: 'vscode' as const, window: '7' }

describe('the links of a sign-in', () => {
  it('ask the web app, which reads the same request', () => {
    const url = new URL(signInPageFor('https://adlc.example.com', request))
    expect(url.origin + url.pathname).toBe('https://adlc.example.com/connect')
    expect(ComputerRequestSchema.parse(Object.fromEntries(url.searchParams))).toEqual(request)
    expect(signInPageFor('https://adlc.example.com', { ...request, window: undefined })).not.toContain('window')
  })

  it('say that the person chose GitHub, and no other way', () => {
    const url = new URL(signInPageFor('https://adlc.example.com', { ...request, method: 'github' }))
    expect(ComputerRequestSchema.parse(Object.fromEntries(url.searchParams)).method).toBe('github')
    expect(ComputerRequestSchema.safeParse({ ...request, method: 'google' }).success).toBe(false)
  })

  it('go back to the window that asked', () => {
    expect(signedInLinkFor(request, key('k'))).toBe(
      `vscode://adlc.adlc-extension/signed-in?code=${key('k')}&state=${key('s')}&windowId=7`,
    )
  })

  it.each([
    ['an editor that is not known', { editor: 'https' }],
    ['a window that is no number', { window: '7&code=x' }],
    ['a short challenge', { challenge: 'abc' }],
    ['a name with a sign that turns the text around', { name: 'Ada\u202e' }],
  ])('refuse %s', (_name, change) => {
    expect(ComputerRequestSchema.safeParse({ ...request, ...change }).success).toBe(false)
  })
})

it('reads the answer of older servers, and older extensions read the one of this server', () => {
  const older = { webUrl: 'https://adlc.example.com' }
  const now = { ...older, signIn: ['github', 'a way of later'] }
  expect(SignInPlaceSchema.parse(older)).toEqual(older)
  expect(SignInPlaceSchema.parse(now)).toEqual(now)
  expect(PlatformSchema.parse(now)).toEqual(older)
})

it('takes the names that computers have', () => {
  for (const name of ['LAPTOP-4F', 'Zoës MacBook Pro', '開発機', '🖥 desk']) {
    expect(ComputerNameSchema.parse(name)).toBe(name)
  }
})
