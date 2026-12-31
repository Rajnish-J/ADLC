// What a client that is not the web app needs to know about the platform it signed in to.
import { z } from 'zod'

/** The answer of GET /platform. */
export const PlatformSchema = z.object({
  /** The address of the web app, for links that open in a browser. */
  webUrl: z.url({ protocol: /^https?$/ }),
})
export type Platform = z.infer<typeof PlatformSchema>
