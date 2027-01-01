// The routes of the coding agent in VS Code. The service checks who may use it.
import {
  AGENT_REQUEST_MAX_BYTES,
  AgentServersQuerySchema,
  AskAgentModelInputSchema,
  CallAgentToolInputSchema,
  type AgentModelEvent,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { streamAnswer } from '../answerStream.js'
import { parse } from '../errors.js'
import { agentFailure, passOn, prepareRequest, type CodingAgentDeps } from './codingAgent.js'
import { callServerTool, listServerTools, type AgentServerDeps } from './codingAgentServers.js'

/** Aborted when nobody waits for the answer any more. */
function goneOf({ raw }: FastifyReply): AbortSignal {
  const gone = new AbortController()
  raw.once('close', () => gone.abort())
  return gone.signal
}

export async function codingAgentRoutes(
  app: FastifyInstance,
  { heartbeatMs, ...deps }: CodingAgentDeps & AgentServerDeps & { heartbeatMs?: number | undefined },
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

  app.get<{ Params: { key: string } }>('/projects/:key/coding-agent/tools', (request, reply) => {
    const { servers } = parse(AgentServersQuerySchema, request.query, 'Name the servers by their ids.')
    return listServerTools(deps, request.me!, request.params.key, servers, goneOf(reply))
  })

  app.post<{ Params: { key: string } }>(
    '/projects/:key/coding-agent/tools/call',
    { config: { limit: 'codingAgent' } },
    (request, reply) => {
      const { me, params, body, log } = request
      const input = parse(CallAgentToolInputSchema, body, 'The call of the tool is not valid.')
      return callServerTool(deps, me!, params.key, input, { signal: goneOf(reply), log })
    },
  )
}
