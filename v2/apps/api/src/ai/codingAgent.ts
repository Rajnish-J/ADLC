// The gateway of the coding agent (ADR 0015): passes one request to a model, and streams its answer. The agent runs in
// VS Code. Here no tool runs, and nothing of the conversation is kept or logged.
import {
  CODE_NOT_ALLOWED,
  codeToAiOf,
  TOOL_CALL_REFUSED,
  type AgentModelEvent,
  type AskAgentModelInput,
  type Me,
} from '@adlc/contracts'
import type { FastifyBaseLogger } from 'fastify'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { describeFailure, HttpError } from '../errors.js'
import { AiError, ToolCallRefused } from './client.js'
import type { ChosenModel, ModelSource } from './models.js'

export interface CodingAgentDeps {
  db: Db
  models: ModelSource
}

/** Refuses who may not use it. The consent of the project is asked for each request: an owner can take it back. */
export async function assertMayUse(db: Db, me: Me, projectKey: string): Promise<void> {
  const { actor, project } = await loadProjectAccess(db, me, projectKey)
  assertCan(actor, 'code.edit')
  if (codeToAiOf(project.settings)) return
  throw new HttpError(
    403,
    CODE_NOT_ALLOWED,
    `${project.key} does not allow that code goes to an AI provider. An owner can switch it on in the project settings.`,
  )
}

export async function prepareRequest(
  { db, models }: CodingAgentDeps,
  me: Me,
  projectKey: string,
  model: string | null,
  log: FastifyBaseLogger,
): Promise<ChosenModel> {
  await assertMayUse(db, me, projectKey)
  return models.chooseListed(me.organization.id, model, log)
}

/** Asks the model. Cancelling the signal ends the request to the provider. */
export async function passOn(
  { ai, model, id }: ChosenModel,
  { system, messages, tools }: AskAgentModelInput,
  { signal, emit, log }: { signal: AbortSignal; emit: (event: AgentModelEvent) => void; log: FastifyBaseLogger },
): Promise<void> {
  const conversation = messages.map((message) => {
    if (message.role !== 'assistant') return message
    const { role, content, toolCalls } = message
    return { role, content, ...(toolCalls ? { toolCalls } : {}) }
  })
  for await (const event of ai.streamChat({ system, messages: conversation, tools, model, signal })) {
    if (event.type !== 'done') emit(event)
    else {
      const { promptTokens, completionTokens } = event.usage
      const usage = promptTokens + completionTokens > 0 ? event.usage : null
      log.info({ model: id, promptTokens, completionTokens }, 'The coding agent asked a model')
      emit({ type: 'done', model: id, cut: event.finishReason === 'length', usage })
    }
  }
}

/** What the agent is told when a request fails. The messages of the AI client hold no key, address or text. */
export function agentFailure(
  error: unknown,
  tools: AskAgentModelInput['tools'],
  log: FastifyBaseLogger,
): AgentModelEvent {
  log.warn({ failure: describeFailure(error) }, 'A request of the coding agent failed')
  if (error instanceof ToolCallRefused) {
    // The name comes from the model, so only one that was offered is passed on.
    const tool = tools.find(({ name }) => name === error.tool)?.name
    return { type: 'error', error: TOOL_CALL_REFUSED, message: error.message, ...(tool ? { tool } : {}) }
  }
  if (error instanceof AiError) return { type: 'error', error: `ai_${error.code}`, message: error.message }
  return { type: 'error', error: 'internal_error', message: 'Something went wrong. Try again.' }
}
