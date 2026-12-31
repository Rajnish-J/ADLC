import { expect, it } from 'vitest'
import { ME } from './testing/platform.js'
import { recordingContent, statusBarContent } from './statusBar.js'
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

it('says that a run is recorded, how much of it, and that it is paused', () => {
  const run = { name: 'DEMO-12', isPaused: false, isExtended: false }
  expect(recordingContent(run)).toMatchObject({ text: '$(record) Recording DEMO-12', isWarning: false })
  expect(recordingContent(run).tooltip).toContain('no output')
  expect(recordingContent({ ...run, isExtended: true }).tooltip).toContain('also commands, their output')
  expect(recordingContent({ ...run, isPaused: true })).toMatchObject({
    text: expect.stringMatching(/paused$/),
    isWarning: true,
  })
})
