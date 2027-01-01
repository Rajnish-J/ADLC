// Personal access tokens: how the VS Code extension, or a script, calls the API as a person without a browser session.
// The rules are in docs/adr/0006-identity-linking-and-session-model.md (Other clients and modes).
import { z } from 'zod'
import { SessionHashSchema } from './auth.js'

/** Every token starts with this, so the API can tell it from a bearer the web app signed. */
export const ACCESS_TOKEN_PREFIX = 'sdlc_pat_'

/** How long a new token can last, in days. Every token that a person copies expires. */
export const ACCESS_TOKEN_EXPIRY_DAYS = [30, 90, 365] as const
export const DEFAULT_ACCESS_TOKEN_EXPIRY_DAYS = 90

/** Creating a token needs a sign-in no older than this. */
export const RECENT_SIGN_IN_SECONDS = 10 * 60

/**
 * `token`: made in the web app and copied, for scripts and computers without a browser. `computer`: VS Code on a computer,
 * signed in through the browser. That one never ends by itself (#237).
 */
export const ACCESS_TOKEN_KINDS = ['token', 'computer'] as const
export const AccessTokenKindSchema = z.enum(ACCESS_TOKEN_KINDS)
export type AccessTokenKind = z.infer<typeof AccessTokenKindSchema>

/** A token as its owner sees it. The token itself is never sent again. */
export const AccessTokenSchema = z.object({
  id: z.uuid(),
  kind: AccessTokenKindSchema,
  /** For a computer, what it calls itself. */
  name: z.string(),
  /** The token's first characters, to tell tokens apart. */
  hint: z.string(),
  createdAt: z.iso.datetime(),
  /** Null until the token is first used. Written at most once a minute. */
  lastUsedAt: z.iso.datetime().nullable(),
  /** Null for a computer. */
  expiresAt: z.iso.datetime().nullable(),
})
export type AccessToken = z.infer<typeof AccessTokenSchema>

/** The answer of GET /tokens: the tokens that are not revoked, expired ones included. */
export const AccessTokensSchema = z.object({ tokens: z.array(AccessTokenSchema) })

/** The body of POST /tokens. */
export const CreateAccessTokenSchema = z.object({
  name: z.string().trim().min(1).max(80),
  expiresInDays: z.literal(ACCESS_TOKEN_EXPIRY_DAYS).default(DEFAULT_ACCESS_TOKEN_EXPIRY_DAYS),
})
export type CreateAccessToken = z.infer<typeof CreateAccessTokenSchema>

/** Its answer, the only time the token is sent. */
export const CreatedAccessTokenSchema = z.object({ token: z.string(), accessToken: AccessTokenSchema })
export type CreatedAccessToken = z.infer<typeof CreatedAccessTokenSchema>

/** The body of POST /internal/auth/sign-out-everywhere. */
export const SignOutEverywhereRequestSchema = z.object({
  /** The session that asks. Every session of its user ends, this one too. */
  sid: SessionHashSchema,
  /** Whether the user's personal access tokens are revoked as well, and VS Code is signed out on every computer. */
  revokeTokens: z.boolean(),
})
export type SignOutEverywhereRequest = z.infer<typeof SignOutEverywhereRequestSchema>
