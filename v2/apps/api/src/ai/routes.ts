// What the clients need to know about the AI provider.
import type { AiModels } from '@adlc/contracts'
import type { FastifyBaseLogger, FastifyInstance } from 'fastify'
import type { AiClient } from './client.js'

/**
 * The models for the picker. The provider's list may be missing or unreachable, so AI_CHAT_MODEL is always on it. The
 * embedding model cannot chat, so it is left out.
 */
async function availableModels(ai: AiClient, log: FastifyBaseLogger): Promise<string[]> {
  let listed: string[] = []
  try {
    listed = await ai.listModels()
  } catch (error) {
    log.warn(
      { failure: error instanceof Error ? error.message : 'unknown error' },
      'No model list from the AI provider',
    )
  }
  const ids = new Set(listed)
  if (ai.embeddingModel) ids.delete(ai.embeddingModel)
  ids.add(ai.chatModel)
  return [...ids].sort()
}

export async function aiRoutes(app: FastifyInstance, { ai }: { ai: AiClient | null }): Promise<void> {
  app.get('/ai/models', async (request): Promise<AiModels> => {
    if (!ai) return { configured: false, models: [], defaultModel: null, contextWindow: null }
    const ids = await availableModels(ai, request.log)
    return {
      configured: true,
      models: ids.map((id) => ({ id })),
      defaultModel: ai.chatModel,
      contextWindow: ai.contextWindow,
    }
  })
}
