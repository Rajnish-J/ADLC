import { expect, it } from 'vitest'
import { ME } from './testing/platform.js'
import { statusBarContent } from './statusBar.js'
import type { ConnectionState } from './platform/connection.js'

const url = 'https://api.example.com'

it.each<[ConnectionState, string, string | undefined, boolean]>([
  [{ status: 'signedOut' }, 'Sign in', 'adlc.signIn', false],
  [{ status: 'connecting' }, 'Connecting', undefined, false],
  [{ status: 'connected', url, me: ME }, 'Connected', 'adlc.openWeb', false],
  [{ status: 'offline', url, reason: 'Nobody home.' }, 'Offline', 'adlc.signIn', true],
  [{ status: 'refused', url }, 'Sign in again', 'adlc.signIn', true],
])('shows %j', (state, text, command, isWarning) => {
  const content = statusBarContent(state)
  expect(content.text).toMatch(new RegExp(`ADLC: ${text}$`))
  expect(content).toMatchObject({ command, isWarning })
})

it('says who is connected to what, and why it is offline', () => {
  const connected = statusBarContent({ status: 'connected', url, me: ME }).tooltip
  for (const part of ['Ada', 'Demo', url]) expect(connected).toContain(part)
  expect(statusBarContent({ status: 'offline', url, reason: 'Nobody home.' }).tooltip).toContain('Nobody home.')
})
