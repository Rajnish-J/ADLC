// What a client that is not the web app needs to know about the platform it signed in to.
import { z } from 'zod'

/** The answer of GET /platform. */
export const PlatformSchema = z.object({
  /** The address of the web app, for links that open in a browser. */
  webUrl: z.url({ protocol: /^https?$/ }),
})
export type Platform = z.infer<typeof PlatformSchema>

/**
 * The answer of GET /sign-in, which needs no sign-in. Servers from before #243 do not name their ways, and a later one can
 * name a way that this client does not know.
 */
export const SignInPlaceSchema = PlatformSchema.extend({
  /** The ways to sign in to the web app that are configured: SignInMethod values. */
  signIn: z.array(z.string()).optional(),
})
export type SignInPlace = z.infer<typeof SignInPlaceSchema>
