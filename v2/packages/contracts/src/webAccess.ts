// Whether assistants may read web pages and search the web (ADR 0017). Only organization admins see and change it. What
// it allows is on the page with all tools, for everyone.
import { z } from 'zod'

export const WEB_SEARCH_PROVIDERS = ['brave', 'tavily'] as const
export const WebSearchProviderSchema = z.enum(WEB_SEARCH_PROVIDERS)
export type WebSearchProvider = z.infer<typeof WebSearchProviderSchema>

/** The answer of GET /web-access. Off, without domains and without a search, until somebody changes it. */
export const WebAccessSchema = z.object({
  enabled: z.boolean(),
  /** Only these domains and what is below them. Empty: all of the public internet. */
  allowedDomains: z.array(z.string()),
  /** Whose search is used. Null without a key. The key itself never comes back. */
  searchProvider: WebSearchProviderSchema.nullable(),
  /** False without REPO_CREDENTIAL_KEY: no key can be stored then. */
  canStoreKey: z.boolean(),
})
export type WebAccess = z.infer<typeof WebAccessSchema>

/** Such as `example.com`, without a protocol, a port or a path. */
const domain = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/, 'Give a domain, such as example.com.')

/** The body of PATCH /web-access. Fields that are left out do not change. */
export const UpdateWebAccessInputSchema = z.strictObject({
  enabled: z.boolean().optional(),
  allowedDomains: z
    .array(domain)
    .max(100)
    .transform((domains) => [...new Set(domains)])
    .optional(),
  /** Replaces the provider and its key. Null removes both. */
  search: z
    .strictObject({
      provider: WebSearchProviderSchema,
      key: z
        .string()
        .trim()
        .min(1, 'Give the key.')
        .max(500)
        .regex(/^[\x21-\x7e]+$/, 'A key has no spaces.'),
    })
    .nullable()
    .optional(),
})
export type UpdateWebAccessInput = z.input<typeof UpdateWebAccessInputSchema>
