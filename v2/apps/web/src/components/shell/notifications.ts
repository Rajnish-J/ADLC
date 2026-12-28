// What a notification says (#135). Shown as text only: a token name is the person's own words.
import type { Notification } from '@adlc/contracts'
import { minute } from '../../lib/format.ts'

const PROVIDERS = { google: 'Google', github: 'GitHub' } as const
const CLIENTS: Record<string, string> = { web: 'the web app', extension: 'VS Code', api: 'the API' }

/** One sentence, which never holds the token. */
export function describeNotification(notification: Notification): string {
  const when = minute(notification.createdAt)
  switch (notification.kind) {
    case 'token.created': {
      const { name, hint, client } = notification.data
      const from = CLIENTS[client.replace(/:chat$/, '')] ?? client
      return `An access token “${name}” (${hint}…) was created for you from ${from} on ${when}.`
    }
    case 'identity.linked':
      return `Your ${PROVIDERS[notification.data.provider]} account was linked to your account on ${when}.`
  }
}

/** Where the person can act on it: revoke the token, or see their accounts. */
export const notificationHref = (notification: Notification): string =>
  notification.kind === 'token.created' ? '/settings/tokens' : '/account'

/** The badge: nothing when all are seen, and never a long number. */
export const unreadBadge = (unread: number): string | null => (unread === 0 ? null : unread > 9 ? '9+' : String(unread))
