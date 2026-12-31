// What can go wrong with the AI provider. The messages never hold the key, the prompt or what the provider wrote,
// so they are safe to log.

export type AiErrorCode = 'unreachable' | 'timeout' | 'rejected' | 'bad_response' | 'embeddings_unavailable'

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    /** The HTTP status, when the provider refused the request. */
    readonly status?: number,
  ) {
    super(message)
    this.name = 'AiError'
  }
}

export const badResponse = () => new AiError('bad_response', 'The AI provider did not give a usable answer.')
