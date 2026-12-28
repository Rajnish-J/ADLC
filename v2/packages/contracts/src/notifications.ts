// Notifications: what the platform tells a person about their own account (ADR 0006; #135). They never hold a token or
// its hash, only what tells the person what happened and when.
import { z } from 'zod'
import { OAuthProviderSchema } from './roles.js'

/** How many the list gives, newest first. */
export const NOTIFICATION_LIST_LIMIT = 20

/** A personal access token was created for the person. */
export const TokenCreatedNotificationDataSchema = z.object({
  name: z.string(),
  /** The token's first characters, as the token list shows them. */
  hint: z.string(),
  expiresAt: z.iso.datetime(),
  /** The client the request came from, as the audit log records it. */
  client: z.string(),
})

/** Another sign-in account was linked to the person automatically, at sign-in. */
export const IdentityLinkedNotificationDataSchema = z.object({ provider: OAuthProviderSchema })

const common = {
  id: z.uuid(),
  /** When it happened. */
  createdAt: z.iso.datetime(),
  /** Null until the person has seen it. */
  readAt: z.iso.datetime().nullable(),
}

export const NotificationSchema = z.discriminatedUnion('kind', [
  z.object({ ...common, kind: z.literal('token.created'), data: TokenCreatedNotificationDataSchema }),
  z.object({ ...common, kind: z.literal('identity.linked'), data: IdentityLinkedNotificationDataSchema }),
])
export type Notification = z.infer<typeof NotificationSchema>
export type NotificationKind = Notification['kind']
export const NOTIFICATION_KINDS = ['token.created', 'identity.linked'] as const satisfies NotificationKind[]

/** The answer of GET /notifications: the latest, and how many the person has not seen. */
export const NotificationListSchema = z.object({
  notifications: z.array(NotificationSchema),
  unread: z.int().nonnegative(),
})
export type NotificationList = z.infer<typeof NotificationListSchema>

/** The body of POST /notifications/read: every notification up to and including this one is marked as seen. */
export const MarkNotificationsReadInputSchema = z.strictObject({ upTo: z.uuid() })
export type MarkNotificationsReadInput = z.infer<typeof MarkNotificationsReadInputSchema>
