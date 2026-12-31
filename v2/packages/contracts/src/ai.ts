// What the clients may know about the AI provider. The provider's address and key stay on the server.
import { z } from 'zod'

/** The answer of GET /ai/models, for the model picker. */
export const AiModelsSchema = z.object({
  /** False when no AI provider is set up. The list is then empty and the other fields are null. */
  configured: z.boolean(),
  /** The models a person can pick, sorted by id. Only the default one when the provider gives no list. */
  models: z.array(z.object({ id: z.string().min(1) })),
  /** The model used when a person has not picked one (AI_CHAT_MODEL). */
  defaultModel: z.string().min(1).nullable(),
  /** How many tokens a conversation may use (AI_CONTEXT_WINDOW), or null when it is not set. */
  contextWindow: z.number().int().positive().nullable(),
})
export type AiModels = z.infer<typeof AiModelsSchema>
