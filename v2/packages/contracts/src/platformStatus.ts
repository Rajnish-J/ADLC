// What is set up on the platform, for organization admins. There is no place in it for text from the settings: no
// address, no key and no message of an error, so that none of them can hold a secret.
import { z } from 'zod'

export const PLATFORM_PARTS = [
  'database',
  'orchestrator',
  'sign_in',
  'vault',
  'ai',
  'embeddings',
  'github_app',
  'github_webhooks',
] as const
export const PlatformPartIdSchema = z.enum(PLATFORM_PARTS)
export type PlatformPartId = z.infer<typeof PlatformPartIdSchema>

/**
 * `works`: it answered just now. `set_up`: its settings are there, and nothing was tried. `down`: it is set up, and did not
 * answer or refused. `missing`: it has no settings.
 */
export const PART_STATES = ['works', 'set_up', 'down', 'missing'] as const
export const PartStateSchema = z.enum(PART_STATES)
export type PartState = z.infer<typeof PartStateSchema>

export const SIGN_IN_METHODS = ['google', 'github', 'dev'] as const
export const SignInMethodSchema = z.enum(SIGN_IN_METHODS)
export type SignInMethod = z.infer<typeof SignInMethodSchema>

export const PlatformStatusSchema = z.strictObject({
  parts: z.array(z.strictObject({ id: PlatformPartIdSchema, state: PartStateSchema })),
  /** How people can sign in. `dev` means without a password, which is only for development. */
  signIn: z.array(SignInMethodSchema),
  /** The providers that admins added, without the one of the settings. `failed`: of those, whose last test failed. */
  aiProviders: z.strictObject({ added: z.int(), failed: z.int() }).nullable(),
  /** How many requests are allowed in which time. `all` and the named kinds count per person, `failures` per address. */
  limits: z.array(z.strictObject({ id: z.string().regex(/^[a-zA-Z]+$/), max: z.int(), seconds: z.int() })),
  checkedAt: z.iso.datetime(),
})
export type PlatformStatus = z.infer<typeof PlatformStatusSchema>
