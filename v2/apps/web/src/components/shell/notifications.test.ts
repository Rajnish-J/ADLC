import type { Notification } from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import { describeNotification, notificationHref, unreadBadge } from './notifications.ts'

const base = { id: '0b6d1c0e-7c1f-4f7e-9a51-6f0d9e0b1a01', createdAt: '2026-12-28T10:05:00.000Z', readAt: null }
const token = (client: string): Notification => ({
  ...base,
  kind: 'token.created',
  data: { name: 'Laptop', hint: 'sdlc_pat_ab12', expiresAt: '2027-03-28T10:05:00.000Z', client },
})

describe('describeNotification', () => {
  it('says which token was made, from where and when', () => {
    expect(describeNotification(token('web'))).toBe(
      'An access token “Laptop” (sdlc_pat_ab12…) was created for you from the web app on 2026-12-28 10:05 UTC.',
    )
    expect(describeNotification(token('web:chat'))).toContain('from the web app')
    expect(describeNotification(token('something'))).toContain('from something')
    expect(notificationHref(token('web'))).toBe('/settings/tokens')
  })

  it('says on which computer VS Code was signed in', () => {
    const data = { tokenKind: 'computer', name: 'LAPTOP', hint: 'x', expiresAt: null, client: 'extension' } as const
    const signedIn: Notification = { ...base, kind: 'token.created', data }
    expect(describeNotification(signedIn)).toBe(
      'VS Code was signed in as you on the computer “LAPTOP” on 2026-12-28 10:05 UTC.',
    )
    expect(notificationHref(signedIn)).toBe('/settings/tokens')
  })

  it('says which account was linked and when', () => {
    const linked: Notification = { ...base, kind: 'identity.linked', data: { provider: 'github' } }
    expect(describeNotification(linked)).toBe('Your GitHub account was linked to your account on 2026-12-28 10:05 UTC.')
    const removed: Notification = { ...linked, kind: 'identity.unlinked' }
    expect(describeNotification(removed)).toBe(
      'Your GitHub account was removed from your account on 2026-12-28 10:05 UTC.',
    )
    expect(notificationHref(removed)).toBe('/account')
    const data = { login: 'ada', hint: 'WXYZ', client: 'extension' }
    expect(describeNotification({ ...base, kind: 'github.token_saved', data })).toBe(
      'A GitHub token of @ada (…WXYZ) was saved for your commits from VS Code on 2026-12-28 10:05 UTC.',
    )
    expect(notificationHref(linked)).toBe('/account')
  })

  it('says which run waits, and leads to it', () => {
    const data = { projectKey: 'DEMO', runId: 'r1', stepId: 'build-1', workflowName: 'Delivery' }
    const waiting: Notification = { ...base, kind: 'run.waiting', data }
    expect(describeNotification(waiting)).toBe(
      'A run of “Delivery” in DEMO waits for you since 2026-12-28 10:05 UTC: a rule needs your approval.',
    )
    expect(notificationHref(waiting)).toBe('/projects/DEMO/workflow/runs/r1')
  })
})

it.each([
  [0, null],
  [3, '3'],
  [12, '9+'],
])('shows %i unread as %j', (unread, badge) => {
  expect(unreadBadge(unread)).toBe(badge)
})
