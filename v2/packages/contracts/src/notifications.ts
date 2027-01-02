// Notifications: what the platform tells a person about their own account (ADR 0006; #135), and which runs wait for them
// because of a rule (#183). They never hold a token or its hash, only what tells the person what happened and when.
import { z } from 'zod'
import { AccessTokenKindSchema } from './accessTokens.js'
import { OAuthProviderSchema } from './roles.js'

/** How many the list gives, newest first. */
export const NOTIFICATION_LIST_LIMIT = 20

/** A personal access token was created for the person, or VS Code was signed in on a computer. */
export const TokenCreatedNotificationDataSchema = z.object({
  /** Notifications from before computers could sign in have none. They are about a token that was copied. */
  tokenKind: AccessTokenKindSchema.optional(),
  name: z.string(),
  /** The token's first characters, as the token list shows them. */
  hint: z.string(),
  expiresAt: z.iso.datetime().nullable(),
  /** The client the request came from, as the audit log records it. */
  client: z.string(),
})

/** Another sign-in account was linked to the person, by themselves or automatically at a sign-in. */
export const IdentityLinkedNotificationDataSchema = z.object({ provider: OAuthProviderSchema })

/** A sign-in account was taken off. */
export const IdentityUnlinkedNotificationDataSchema = z.object({ provider: OAuthProviderSchema })

/** A GitHub access token was saved, with which the platform commits as the person. */
export const GitHubTokenSavedNotificationDataSchema = z.object({
  /** The GitHub account. */
  login: z.string(),
  /** The token's last characters. */
  hint: z.string(),
  /** The client the request came from, as the audit log records it. */
  client: z.string(),
})

/** A run of a project that the person leads did something that a rule needs approval for. */
export const RunWaitingNotificationDataSchema = z.object({
  projectKey: z.string(),
  runId: z.uuid(),
  stepId: z.string(),
  workflowName: z.string(),
})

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
  z.object({ ...common, kind: z.literal('identity.unlinked'), data: IdentityUnlinkedNotificationDataSchema }),
  z.object({ ...common, kind: z.literal('github.token_saved'), data: GitHubTokenSavedNotificationDataSchema }),
  z.object({ ...common, kind: z.literal('run.waiting'), data: RunWaitingNotificationDataSchema }),
])
export type Notification = z.infer<typeof NotificationSchema>
export type NotificationKind = Notification['kind']
export const NOTIFICATION_KINDS = [
  'token.created',
  'identity.linked',
  'identity.unlinked',
  'github.token_saved',
  'run.waiting',
] as const satisfies NotificationKind[]

/** The answer of GET /notifications: the latest, and how many the person has not seen. */
export const NotificationListSchema = z.object({
  notifications: z.array(NotificationSchema),
  unread: z.int().nonnegative(),
})
export type NotificationList = z.infer<typeof NotificationListSchema>

/** The body of POST /notifications/read: every notification up to and including this one is marked as seen. */
export const MarkNotificationsReadInputSchema = z.strictObject({ upTo: z.uuid() })
export type MarkNotificationsReadInput = z.infer<typeof MarkNotificationsReadInputSchema>
