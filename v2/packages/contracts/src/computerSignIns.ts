// Signing in to VS Code through the browser (ADR 0006, Other clients and modes; #237). The window makes a secret and
// shows only its hash, the challenge. The web app gives a code for that hash, and the code is worth nothing without the
// secret. So a link never holds anything that signs somebody in.
import { z } from 'zod'
import { AccessTokenSchema } from './accessTokens.js'
import { EXTENSION_ID } from './runs.js'

/** How long a code works, from the yes of the person. */
export const SIGN_IN_CODE_SECONDS = 5 * 60

/** A computer that was not used for this long is pointed out in the web app. */
export const UNUSED_COMPUTER_DAYS = 90

/** 32 random bytes, or a SHA-256, as base64url. */
const KeySchema = z.string().regex(/^[\w-]{43}$/)

/** What the computer calls itself. Without signs that nobody sees, because a person decides by this name. */
export const ComputerNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^\P{C}+$/u)

/** The editors that links can go back to. Any other address could lead somewhere else. */
export const EDITOR_SCHEMES = ['vscode', 'vscode-insiders', 'vscodium', 'code-oss', 'cursor', 'windsurf'] as const

/** What the window asks for, in the address of the page that asks the person. */
export const ComputerRequestSchema = z.object({
  name: ComputerNameSchema,
  challenge: KeySchema,
  /** Comes back with the code, so that the window knows its own request. */
  state: KeySchema,
  editor: z.enum(EDITOR_SCHEMES),
  /** The window that VS Code opens the link in. */
  window: z
    .string()
    .regex(/^\d{1,10}$/)
    .optional(),
  /** Set when the person chose GitHub in VS Code. The page then makes sure that GitHub is linked to their account. */
  method: z.enum(['github']).optional(),
})
export type ComputerRequest = z.infer<typeof ComputerRequestSchema>

export const SIGN_IN_PAGE = '/connect'

const queryOf = (values: Record<string, string | undefined>) =>
  Object.entries(values)
    .flatMap(([name, value]) => (value === undefined ? [] : [`${name}=${encodeURIComponent(value)}`]))
    .join('&')

export const signInPageFor = (webUrl: string, request: ComputerRequest): string =>
  `${webUrl}${SIGN_IN_PAGE}?${queryOf(request)}`

/** Opens VS Code again, with the code. */
export function signedInLinkFor({ editor, window, state }: ComputerRequest, code: string): string {
  return `${editor}://${EXTENSION_ID}/signed-in?${queryOf({ code, state, windowId: window })}`
}

/** The body of POST /tokens/computers, which only a person in the web app can send. */
export const AllowComputerInputSchema = z.strictObject({ name: ComputerNameSchema, challenge: KeySchema })
export type AllowComputerInput = z.infer<typeof AllowComputerInputSchema>
export const AllowedComputerSchema = z.object({ code: KeySchema })

/** The body of POST /sign-in/computer. Nobody is signed in yet, so the code and the secret together prove who asks. */
export const SignInComputerInputSchema = z.strictObject({ code: KeySchema, verifier: KeySchema })
export type SignInComputerInput = z.infer<typeof SignInComputerInputSchema>
/** Its answer, the only time the token is sent. */
export const SignedInComputerSchema = z.object({ token: z.string(), accessToken: AccessTokenSchema })
export type SignedInComputer = z.infer<typeof SignedInComputerSchema>
