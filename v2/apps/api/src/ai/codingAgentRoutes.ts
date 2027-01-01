// The route of the coding agent in VS Code. The service checks who may use it.
import { AGENT_REQUEST_MAX_BYTES, AskAgentModelInputSchema, type AgentModelEvent } from '@adlc/contracts'
import type { FastifyInstance } from 'fastify'
import { streamAnswer } from '../answerStream.js'
import { parse } from '../errors.js'
import { agentFailure, passOn, prepareRequest, type CodingAgentDeps } from './codingAgent.js'

export async function codingAgentRoutes(
  app: FastifyInstance,
  { heartbeatMs, ...deps }: CodingAgentDeps & { heartbeatMs?: number | undefined },
): Promise<void> {
  app.post<{ Params: { key: string } }>(
    '/projects/:key/coding-agent/answers',
    { bodyLimit: AGENT_REQUEST_MAX_BYTES, config: { limit: 'codingAgent' } },
    async (request, reply) => {
      const { me, params, log } = request
      const input = parse(AskAgentModelInputSchema, request.body, 'The request of the coding agent is not valid.')
      const chosen = await prepareRequest(deps, me!, params.key, input.model, log)
      const controller = new AbortController()
      const failed = (error: unknown) => agentFailure(error, input.tools, log)
      await streamAnswer<AgentModelEvent>(reply, { controller, failed, heartbeatMs }, (emit) =>
        passOn(chosen, input, { signal: controller.signal, emit, log }),
      )
    },
  )
}
