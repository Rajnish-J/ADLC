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

/** The provider refused the whole request because of a call that the model made. Another try can work. */
export class ToolCallRefused extends AiError {
  constructor(
    message: string,
    status: number | undefined,
    /** The tool of that call, when the provider names it. It comes from the model, so it may not exist. */
    readonly tool: string | null,
  ) {
    super('rejected', message, status)
  }
}

/** Groq is known to do this. Others answer, and the model can correct itself. */
const REFUSED_CALL = /tool_use_failed|not in request\.tools|did not match schema/i
const REFUSED_TOOL = /\b(?:call|for) tool ['"`\\]*([\w-]{1,200})/i

/** What a refusal says about a call of the model. Null when it is about something else. */
export const refusedCallIn = (said: string): { tool: string | null } | null =>
  REFUSED_CALL.test(said) ? { tool: REFUSED_TOOL.exec(said)?.[1] ?? null } : null

export const badResponse = () => new AiError('bad_response', 'The AI provider did not give a usable answer.')
