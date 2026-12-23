// Sign-in: what the web app sends to the API's internal auth routes after a provider has verified a person, and the
// errors a sign-in can end with. The rules are in docs/adr/0006-identity-linking-and-session-model.md.
import { z } from 'zod'
import { OAuthProviderSchema } from './roles.js'

/** The audience of the token the web app sends to the API's internal auth routes. */
export const INTERNAL_AUTH_AUDIENCE = 'adlc-api-auth'
/** The `typ` header of every token the web app signs. */
export const TOKEN_TYPE = 'adlc+jwt'
/** The longest an internal auth token may live, in seconds. */
export const INTERNAL_TOKEN_SECONDS = 60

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
