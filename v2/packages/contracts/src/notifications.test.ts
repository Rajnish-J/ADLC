import { describe, expect, it } from 'vitest'
import { MarkNotificationsReadInputSchema, NotificationListSchema, NotificationSchema } from './notifications.js'

const base = { id: '0b6d1c0e-7c1f-4f7e-9a51-6f0d9e0b1a01', createdAt: '2026-12-28T10:00:00.000Z', readAt: null }

describe('NotificationSchema', () => {
  it('reads a new token and an automatic link', () => {
    const token = {
      ...base,
      kind: 'token.created',
      data: { name: 'Laptop', hint: 'sdlc_pat_ab12', expiresAt: '2027-03-28T10:00:00.000Z', client: 'web' },
    }
    expect(NotificationSchema.parse(token)).toEqual(token)
    expect(NotificationSchema.parse({ ...base, kind: 'identity.linked', data: { provider: 'google' } })).toMatchObject({
      kind: 'identity.linked',
    })
    const unlinked = { ...base, kind: 'identity.unlinked', data: { provider: 'github' } }
    expect(NotificationSchema.parse(unlinked)).toEqual(unlinked)
  })

  it('drops anything else in the data, such as a token', () => {
    const parsed = NotificationSchema.parse({
      ...base,
      kind: 'token.created',
      data: { name: 'x', hint: 'sdlc_pat_ab12', expiresAt: base.createdAt, client: 'web', token: 'sdlc_pat_secret' },
    })
    expect(JSON.stringify(parsed)).not.toContain('secret')
  })

  it('refuses an unknown kind', () => {
    expect(NotificationSchema.safeParse({ ...base, kind: 'other', data: {} }).success).toBe(false)
  })
})

it('lists with an unread count, and marks read up to one notification', () => {
  expect(NotificationListSchema.parse({ notifications: [], unread: 0 })).toEqual({ notifications: [], unread: 0 })
  expect(MarkNotificationsReadInputSchema.safeParse({ upTo: base.id }).success).toBe(true)
  expect(MarkNotificationsReadInputSchema.safeParse({ upTo: base.id, all: true }).success).toBe(false)
})
