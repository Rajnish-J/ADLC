// What the clients need to know about the AI providers (ADR 0007 and ADR 0016). A key never leaves the server, and the
// address of a provider is shown only to organization admins.
import { z } from 'zod'

/** `compatible`: any address that speaks the OpenAI Chat Completions format. */
export const AI_PROVIDER_KINDS = ['anthropic', 'openai', 'groq', 'compatible'] as const
export const AiProviderKindSchema = z.enum(AI_PROVIDER_KINDS)
export type AiProviderKind = z.infer<typeof AiProviderKindSchema>

export const AI_PROVIDER_LABELS: Record<AiProviderKind, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  groq: 'Groq',
  compatible: 'OpenAI-compatible',
}

/** Where the known kinds are. A compatible provider needs an address of its own. */
export const AI_PROVIDER_ADDRESSES: Record<Exclude<AiProviderKind, 'compatible'>, string> = {
  anthropic: 'https://api.anthropic.com/v1',
  openai: 'https://api.openai.com/v1',
  groq: 'https://api.groq.com/openai/v1',
}

/** A model that a person can pick. A model that the catalog does not know has only its id. */
export const AiModelSchema = z.object({
  /** What a chat keeps. A model of a stored provider is named `<id of the provider>/<name of the model>`. */
  id: z.string().min(1),
  label: z.string().min(1).optional(),
  /** What it is good at. */
  description: z.string().min(1).optional(),
  /** How many tokens a conversation may use. */
  contextWindow: z.int().positive().optional(),
  /** In US dollars for a million tokens. */
  price: z
    .object({
      input: z.number().nonnegative(),
      output: z.number().nonnegative(),
      /** When somebody last compared it with the page of the provider. */
      checkedOn: z.iso.date(),
    })
    .optional(),
  /** The stored provider. Left out for the one in the settings of the server. */
  provider: z.object({ id: z.uuid(), name: z.string().min(1), kind: AiProviderKindSchema }).optional(),
  /** Why it cannot be picked, for example because the key was refused. Left out when it can. */
  problem: z.string().min(1).optional(),
})
export type AiModel = z.infer<typeof AiModelSchema>

/** The answer of GET /ai/models, for the model picker. */
export const AiModelsSchema = z.object({
  /** False when no model can answer: no provider is set up, or none of their keys works. There is no default then. */
  configured: z.boolean(),
  /**
   * The models a person can pick: first those of the server's settings, sorted by id, then those of each stored provider.
   * Only the default one when the provider gives no list.
   */
  models: z.array(AiModelSchema),
  /** The model used when a person has not picked one: AI_CHAT_MODEL, or the first that works. */
  defaultModel: z.string().min(1).nullable(),
  /** How many tokens a conversation may use (AI_CONTEXT_WINDOW), or null when it is not set. */
  contextWindow: z.number().int().positive().nullable(),
})
export type AiModels = z.infer<typeof AiModelsSchema>

// The providers, for organization admins.

/** What came out when the key was last tried. */
export const AiProviderTestSchema = z.object({
  at: z.iso.datetime(),
  ok: z.boolean(),
  /** What went wrong. Null when it worked. Never holds the key or what the provider wrote. */
  problem: z.string().nullable(),
  /** How many models the provider listed. */
  models: z.int().nonnegative(),
})
export type AiProviderTest = z.infer<typeof AiProviderTestSchema>

export const AiProviderSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: AiProviderKindSchema,
  baseUrl: z.string(),
  enabled: z.boolean(),
  /** Models that the provider does not list itself. */
  extraModels: z.array(z.string()),
  /** Null until somebody tests it. */
  lastTest: AiProviderTestSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type AiProvider = z.infer<typeof AiProviderSchema>

/** The answer of GET /ai/providers. */
export const AiProviderListSchema = z.object({
  providers: z.array(AiProviderSchema),
  /** False without REPO_CREDENTIAL_KEY: no key can be stored then. */
  canStoreKeys: z.boolean(),
  /** The model of the server's own settings, or null without them. */
  serverModel: z.string().nullable(),
})
export type AiProviderList = z.infer<typeof AiProviderListSchema>

const name = z.string().trim().min(1, 'Give it a name.').max(60)
const baseUrl = z
  .url({ protocol: /^https?$/, error: 'Give an address that starts with https://.' })
  .max(500)
  .refine((url) => !/^[^/]*\/\/[^/?#]*@/.test(url), 'Leave out the user name and password.')
  .refine((url) => !/[?#]/.test(url), 'Leave out everything from the ? or # on.')
const apiKey = z
  .string()
  .trim()
  .min(1, 'Give the key.')
  .max(2_000)
  // Anything else could not be sent in a header.
  .regex(/^[\x21-\x7e]+$/, 'A key has no spaces or special characters.')
const extraModels = z
  .array(z.string().trim().min(1).max(150))
  .max(50)
  .refine((models) => new Set(models).size === models.length, 'Name each model once.')

/** The body of POST /ai/providers. Only a compatible provider takes an address. */
export const CreateAiProviderInputSchema = z
  .strictObject({
    name,
    kind: AiProviderKindSchema,
    baseUrl: baseUrl.optional(),
    apiKey,
    enabled: z.boolean().default(true),
    extraModels: extraModels.default([]),
  })
  .refine(({ kind, baseUrl: url }) => (kind === 'compatible') === (url !== undefined), {
    path: ['baseUrl'],
    message: 'Only an OpenAI-compatible provider needs an address, and it cannot do without one.',
  })
export type CreateAiProviderInput = z.input<typeof CreateAiProviderInputSchema>

/** The body of PATCH /ai/providers/:id. Fields that are left out do not change. */
export const UpdateAiProviderInputSchema = z
  .strictObject({
    name: name.optional(),
    /** Only of a compatible provider. Needs the key as well, so that the old one is not sent to a new address. */
    baseUrl: baseUrl.optional(),
    /** Replaces the key. The old one cannot be read back. */
    apiKey: apiKey.optional(),
    enabled: z.boolean().optional(),
    extraModels: extraModels.optional(),
  })
  .refine(({ baseUrl: url, apiKey: key }) => url === undefined || key !== undefined, {
    path: ['apiKey'],
    message: 'Give the key again when you change the address.',
  })
export type UpdateAiProviderInput = z.input<typeof UpdateAiProviderInputSchema>
