// Sign-in and sessions: the tokens the web app signs for the API, what it sends to the internal auth routes, and the
// errors a sign-in can end with. The rules are in docs/adr/0006-identity-linking-and-session-model.md.
import { z } from 'zod'
import { UserSchema } from './identity.js'
import { OAuthProviderSchema } from './roles.js'

/** The audience of the token the web app sends to the API's internal auth routes. */
export const INTERNAL_AUTH_AUDIENCE = 'adlc-api-auth'
/** The `typ` header of every token the web app signs. */
export const TOKEN_TYPE = 'adlc+jwt'
/** The longest an internal auth token may live, in seconds. */
export const INTERNAL_TOKEN_SECONDS = 60
/** The audience of the bearer the web app sends to every other route, for a signed-in person. */
export const API_AUDIENCE = 'adlc-api'
/** The longest a bearer may live, in seconds. */
export const API_TOKEN_SECONDS = 5 * 60

/** A session ends this long after its last use, and at the latest this long after sign-in. */
export const SESSION_IDLE_SECONDS = 7 * 24 * 60 * 60
export const SESSION_MAX_SECONDS = 30 * 24 * 60 * 60

/** The session id: 32 random bytes in base64url. Only the browser's encrypted cookie holds it. */
export const SessionIdSchema = z.string().regex(/^[\w-]{43}$/)
/** The SHA-256 of a session id in hex (the `sid` claim). It is what the database stores. */
export const SessionHashSchema = z.string().regex(/^[0-9a-f]{64}$/)

/** Emails are compared after this and nothing else: only A to Z change, and dots and +tags stay. */
export function normalizeEmail(email: string): string {
  return email.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
}

/** The part after the last @, in lowercase. */
export function emailDomain(email: string): string {
  return normalizeEmail(email.slice(email.lastIndexOf('@') + 1))
}

/** What the provider said about the person, after the web app verified it. */
export const SignInRequestSchema = z.object({
  provider: OAuthProviderSchema,
  /** The provider's own id for the account: the `sub` claim for Google, the numeric user `id` for GitHub. */
  providerAccountId: z.string().min(1).max(255),
  email: z.email().max(320),
  emailVerified: z.boolean(),
  /** The Google Workspace domain (`hd` claim). Null for other accounts. */
  hostedDomain: z.string().max(255).nullable(),
  displayName: z.string().trim().min(1).max(200).nullable(),
  avatarUrl: z
    .url({ protocol: /^https?$/ })
    .max(2048)
    .nullable(),
})
export type SignInRequest = z.infer<typeof SignInRequestSchema>

export const SIGN_IN_OUTCOMES = ['returning', 'created', 'linked'] as const

export const SignInResultSchema = z.object({
  userId: z.uuid(),
  /** Whether the user was known, is new, or got this identity added. */
  outcome: z.enum(SIGN_IN_OUTCOMES),
})
export type SignInResult = z.infer<typeof SignInResultSchema>

/**
 * What GitHub sent the web app. Only the API trades it for tokens, so that none of them reaches the web app. Google's
 * answer is a signed token that the web app checks itself, and the API gets what it says.
 */
export const GitHubCodeSchema = z.object({
  provider: z.literal('github'),
  code: z.string().min(1).max(500),
  /** The PKCE verifier of the flow the code belongs to. */
  codeVerifier: z.string().min(43).max(128),
})
export type GitHubCode = z.infer<typeof GitHubCodeSchema>

const PreviousSessionSchema = z.object({
  /** The session this browser had before. It is revoked. */
  previousSid: SessionHashSchema.optional(),
})

/** The body of POST /internal/auth/sign-in. */
export const SignInCallSchema = z.union([
  GitHubCodeSchema.extend(PreviousSessionSchema.shape),
  SignInRequestSchema.extend(PreviousSessionSchema.shape),
])
export type SignInCall = z.infer<typeof SignInCallSchema>

/** Its answer: who signed in, and the new session. */
export const SignInResponseSchema = SignInResultSchema.extend({ sessionId: SessionIdSchema })
export type SignInResponse = z.infer<typeof SignInResponseSchema>

/** A seeded user that dev mode can sign in as. */
export const DevUserSchema = UserSchema.pick({ id: true, email: true, displayName: true, orgRole: true })
export type DevUser = z.infer<typeof DevUserSchema>

/** The answer of GET /internal/auth/dev-users. */
export const DevUsersSchema = z.object({ users: z.array(DevUserSchema) })

/** The body of POST /internal/auth/dev-sign-in, which exists in dev mode only. */
export const DevSignInCallSchema = z.object({
  userId: z.uuid(),
  /** The session this browser had before. It is revoked. */
  previousSid: SessionHashSchema.optional(),
})
export type DevSignInCall = z.infer<typeof DevSignInCallSchema>

/** Its answer: who signed in, and the new session. */
export const DevSignInResponseSchema = z.object({ userId: z.uuid(), sessionId: SessionIdSchema })
export type DevSignInResponse = z.infer<typeof DevSignInResponseSchema>

/** The body of POST /internal/auth/sign-out. */
export const SignOutRequestSchema = z.object({ sid: SessionHashSchema })
export type SignOutRequest = z.infer<typeof SignOutRequestSchema>

export const SIGN_IN_ERRORS = [
  'consent_denied',
  'state_invalid',
  'state_expired',
  'email_unverified',
  'signup_not_allowed',
  'account_exists',
  'provider_error',
  'provider_rate_limited',
  'sign_in_failed',
  'not_configured',
] as const
export const SignInErrorCodeSchema = z.enum(SIGN_IN_ERRORS)
export type SignInErrorCode = z.infer<typeof SignInErrorCodeSchema>

/** The HTTP status and the message for the person, per error. */
export const SIGN_IN_ERROR_DETAILS: Readonly<Record<SignInErrorCode, { status: number; message: string }>> = {
  consent_denied: { status: 403, message: 'Sign-in was cancelled.' },
  state_invalid: { status: 400, message: 'This sign-in link is not valid. Start again.' },
  state_expired: { status: 400, message: 'This sign-in took too long. Start again.' },
  email_unverified: { status: 403, message: 'Verify your email address with your provider, then sign in again.' },
  signup_not_allowed: { status: 403, message: 'This account has no access. Ask an administrator for an invitation.' },
  account_exists: {
    status: 409,
    message: 'An account with this email exists. Sign in with your other provider and link this one from Settings.',
  },
  provider_error: { status: 502, message: 'The sign-in provider did not confirm your account. Try again.' },
  provider_rate_limited: {
    status: 429,
    message: 'The sign-in provider is limiting requests. Wait a little, then try again.',
  },
  sign_in_failed: { status: 502, message: 'Sign-in is not available right now. Try again later.' },
  not_configured: { status: 503, message: 'This sign-in method is not configured.' },
}

export const SignInErrorSchema = z.object({
  error: SignInErrorCodeSchema,
  message: z.string(),
})
export type SignInError = z.infer<typeof SignInErrorSchema>
