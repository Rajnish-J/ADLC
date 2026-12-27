// Chat routes: the assistants, a person's conversations with them, approval cards and drafts.
import {
  AnswerApprovalInputSchema,
  ChatAssistantsQuerySchema,
  ChatSessionSchema,
  ChatTurnInputSchema,
  CreateChatSessionInputSchema,
  SubmitChatDraftInputSchema,
  UpdateChatDraftInputSchema,
  UpdateChatSessionInputSchema,
  type ChatAssistantList,
  type ChatSessionDetail,
  type ChatSessionList,
  type ChatStreamEvent,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { loadProjectAccess } from '../auth/access.js'
import { describeFailure, HttpError, notFound, parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import { ASSISTANTS } from './assistants.js'
import { failureEvent, openCards, startAnswer, startTurn, type EngineDeps, type TurnContext } from './engine.js'
import {
  changeDraft,
  createSession,
  getSession,
  listDrafts,
  listMessages,
  listSessions,
  updateSession,
} from './store.js'
import { submitDraft } from './submit.js'
import { toolsFor } from './toolset.js'

type IdRoute = { Params: { id: string } }

export interface ChatRouteOptions extends EngineDeps {
  heartbeatMs?: number | undefined
}

const HEARTBEAT_MS = 15_000

const callerOf = ({ me, authMethod, auditClient }: FastifyRequest): Caller => ({
  me: me!,
  authMethod: authMethod!,
  client: auditClient!,
})

/** Anything but a uuid would make the database fail. */
function idOf(request: FastifyRequest<IdRoute>, what: string): string {
  const id = ChatSessionSchema.shape.id.safeParse(request.params.id)
  if (!id.success) throw notFound(`There is no such ${what}.`)
  return id.data
}

const SESSIONS = '/chat/sessions'
const DRAFT = '/chat/drafts/:id'

export async function chatRoutes(app: FastifyInstance, options: ChatRouteOptions): Promise<void> {
  const { heartbeatMs = HEARTBEAT_MS, ...deps } = options
  const { db } = deps
  /** The sessions with an answer under way, and how to stop it. */
  const active = new Map<string, AbortController>()
  // An answer can take minutes, and closing the server would wait for it.
  app.addHook('preClose', async () => active.forEach((controller) => controller.abort()))

  app.get('/chat/assistants', async (request): Promise<ChatAssistantList> => {
    const { project } = parse(ChatAssistantsQuerySchema, request.query)
    const me = request.me!
    const access = project ? await loadProjectAccess(db, me, project) : null
    return {
      assistants: ASSISTANTS.map((assistant) => {
        const { name, label, description, draft } = assistant
        return { name, label, description, draft, tools: toolsFor(assistant, me, access).map(({ info }) => info) }
      }),
    }
  })

  app.get(SESSIONS, async (request): Promise<ChatSessionList> => ({ sessions: await listSessions(db, request.me!) }))

  app.post(SESSIONS, async (request, reply) => {
    const input = parse(CreateChatSessionInputSchema, request.body ?? {})
    return reply.code(201).send(await createSession(db, request.me!, input))
  })

  app.get<IdRoute>(`${SESSIONS}/:id`, async (request): Promise<ChatSessionDetail> => {
    const sessionId = idOf(request, 'chat')
    const caller = callerOf(request)
    const session = await getSession(db, caller.me, sessionId)
    const [messages, drafts] = await Promise.all([
      listMessages(db, caller.me, sessionId),
      listDrafts(db, caller.me, sessionId),
    ])
    return { session, messages, drafts, approvals: openCards({ deps, caller, sessionId }, messages) }
  })

  app.patch<IdRoute>(`${SESSIONS}/:id`, (request) => {
    const input = parse(UpdateChatSessionInputSchema, request.body)
    return updateSession(db, request.me!, idOf(request, 'chat'), input)
  })

  /**
   * Answers with a stream. `start` checks the request, so what it refuses is still a normal error, and gives the work
   * whose events are streamed.
   */
  async function stream(
    request: FastifyRequest<IdRoute>,
    reply: FastifyReply,
    start: (context: TurnContext) => Promise<() => Promise<void>>,
  ): Promise<void> {
    const sessionId = idOf(request, 'chat')
    const caller = callerOf(request)
    // First, so that nobody learns that a session of someone else is busy.
    const session = await getSession(db, caller.me, sessionId)
    if (active.has(sessionId)) {
      throw new HttpError(409, 'chat_busy', 'The assistant is still answering. Wait for it to finish.')
    }
    const controller = new AbortController()
    active.set(sessionId, controller)
    const response = reply.raw
    const send = (text: string) => {
      if (!response.destroyed && !response.writableEnded) response.write(text)
    }
    const emit = (event: ChatStreamEvent) => send(`data: ${JSON.stringify(event)}\n\n`)
    let heartbeat: NodeJS.Timeout | undefined
    try {
      const context = { deps, caller, sessionId, signal: controller.signal, emit, log: request.log }
      const work = await start(context)
      reply.hijack()
      response.on('close', () => controller.abort())
      if (response.destroyed) controller.abort()
      else {
        response.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-store, no-transform',
          'x-accel-buffering': 'no',
        })
      }
      // Keeps proxies from closing the stream while the model thinks.
      heartbeat = setInterval(() => send(': keep-alive\n\n'), heartbeatMs)
      try {
        await work()
      } catch (error) {
        // Someone who left gets no answer, and stopping it is no failure.
        if (!controller.signal.aborted) {
          request.log.error({ failure: describeFailure(error) }, 'A chat answer failed')
          emit(failureEvent(error))
        }
      }
      response.end()
    } finally {
      clearInterval(heartbeat)
      active.delete(session.id)
    }
  }

  app.post<IdRoute>(`${SESSIONS}/:id/turns`, { config: { limit: 'chat' } }, async (request, reply) => {
    const { content } = parse(ChatTurnInputSchema, request.body, 'Write a message.')
    await stream(request, reply, (context) => startTurn(context, content))
  })

  app.post<IdRoute>(`${SESSIONS}/:id/approvals`, { config: { limit: 'chat' } }, async (request, reply) => {
    const input = parse(AnswerApprovalInputSchema, request.body, 'Send the card back with its signature.')
    await stream(request, reply, (context) => startAnswer(context, input))
  })

  app.patch<IdRoute>(DRAFT, (request) => {
    const { version, data } = parse(UpdateChatDraftInputSchema, request.body, 'Give the version you edited.')
    return changeDraft(db, request.me!, idOf(request, 'draft'), { version, from: ['open'], set: { data } })
  })

  app.post<IdRoute>(`${DRAFT}/submit`, (request) => {
    const { version } = parse(SubmitChatDraftInputSchema, request.body, 'Give the version you reviewed.')
    return submitDraft(deps, callerOf(request), idOf(request, 'draft'), version)
  })

  // Also frees a draft that was left behind when the API stopped in the middle of submitting it.
  app.post<IdRoute>(`${DRAFT}/discard`, (request) =>
    changeDraft(db, request.me!, idOf(request, 'draft'), {
      from: ['open', 'submitting'],
      set: { status: 'discarded' },
    }),
  )
}
