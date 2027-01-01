// Chat routes: the assistants, a person's conversations with them, approval cards and drafts.
import {
  AnswerApprovalInputSchema,
  ChatAssistantsQuerySchema,
  ChatSessionSchema,
  ChatTurnInputSchema,
  CreateChatSessionInputSchema,
  RateChatMessageInputSchema,
  SubmitChatDraftInputSchema,
  UpdateChatDraftInputSchema,
  UpdateChatSessionInputSchema,
  type ChatAssistantList,
  type ChatOptionList,
  type ChatSessionDetail,
  type ChatSessionList,
  type ChatStreamEvent,
  type Me,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { clientOf, recordAudit } from '../audit/record.js'
import { findProjectById, loadProjectAccess } from '../auth/access.js'
import { describeFailure, HttpError, notFound, parse } from '../errors.js'
import { listPersonalMemory } from '../memory/personal.js'
import type { Caller } from '../projects/service.js'
import { switchesOf } from '../tools/switches.js'
import { ASSISTANTS } from './assistants.js'
import { findAttached, listOptions, nameAttachments } from './attached.js'
import { failureEvent, openCards, startAnswer, startTurn, type EngineDeps, type TurnContext } from './engine.js'
import {
  changeDraft,
  createSession,
  deleteSession,
  getSession,
  listDrafts,
  listMessages,
  listRatings,
  listSessions,
  rateMessage,
  unrateMessage,
  updateSession,
} from './store.js'
import { submitDraft } from './submit.js'
import { chatToolsFor } from './toolset.js'

type IdRoute = { Params: { id: string } }
type MessageRoute = { Params: { id: string; messageId: string } }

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

function messageIdOf(request: FastifyRequest<MessageRoute>): string {
  const id = ChatSessionSchema.shape.id.safeParse(request.params.messageId)
  if (!id.success) throw notFound('There is no such answer.')
  return id.data
}

const SESSIONS = '/chat/sessions'
const RATING = `${SESSIONS}/:id/messages/:messageId/rating`
const DRAFT = '/chat/drafts/:id'

export async function chatRoutes(app: FastifyInstance, options: ChatRouteOptions): Promise<void> {
  const { heartbeatMs = HEARTBEAT_MS, ...deps } = options
  const { db } = deps
  /** The sessions with an answer under way, how to stop it, and when it has ended. */
  const active = new Map<string, { controller: AbortController; ended: Promise<void> }>()
  // An answer can take minutes, and closing the server would wait for it.
  app.addHook('preClose', async () => active.forEach(({ controller }) => controller.abort()))

  /** Null without a project, and for one that the person cannot see. */
  const accessTo = async (me: Me, projectId: string | null) => (projectId ? findProjectById(db, me, projectId) : null)

  app.get('/chat/assistants', async (request): Promise<ChatAssistantList> => {
    const { project } = parse(ChatAssistantsQuerySchema, request.query)
    const me = request.me!
    const access = project ? await loadProjectAccess(db, me, project) : null
    const switches = await switchesOf(db, me.organization.id)
    return {
      assistants: ASSISTANTS.map((assistant) => {
        const { name, label, description, draft } = assistant
        return {
          name,
          label,
          description,
          draft,
          tools: chatToolsFor(assistant, me, access, switches).map(({ info }) => info),
        }
      }),
    }
  })

  app.get('/chat/options', async (request): Promise<ChatOptionList> => {
    const { project } = parse(ChatAssistantsQuerySchema, request.query)
    const me = request.me!
    return { options: await listOptions(db, me, project ? await loadProjectAccess(db, me, project) : null) }
  })

  app.get(SESSIONS, async (request): Promise<ChatSessionList> => ({ sessions: await listSessions(db, request.me!) }))

  app.post(SESSIONS, async (request, reply) => {
    const { attachments, ...input } = parse(CreateChatSessionInputSchema, request.body ?? {})
    const me = request.me!
    const access = await accessTo(me, input.projectId)
    const named = attachments.length > 0 ? await nameAttachments(db, me, access, attachments) : []
    return reply.code(201).send(await createSession(db, me, input, named))
  })

  app.get<IdRoute>(`${SESSIONS}/:id`, async (request): Promise<ChatSessionDetail> => {
    const sessionId = idOf(request, 'chat')
    const caller = callerOf(request)
    const session = await getSession(db, caller.me, sessionId)
    const { attachments } = session
    const access = attachments.length > 0 ? await accessTo(caller.me, session.projectId) : null
    const [messages, drafts, ratings, remembered, { leftOut }] = await Promise.all([
      listMessages(db, caller.me, sessionId),
      listDrafts(db, caller.me, sessionId),
      listRatings(db, caller.me, sessionId),
      listPersonalMemory(db, caller.me, { learnedIn: sessionId }),
      findAttached(db, caller.me, access, attachments),
    ])
    const approvals = openCards({ deps, caller, sessionId }, messages)
    return { session, messages, drafts, ratings, remembered, approvals, leftOut }
  })

  app.patch<IdRoute>(`${SESSIONS}/:id`, async (request) => {
    const { attachments, ...input } = parse(UpdateChatSessionInputSchema, request.body)
    const me = request.me!
    const id = idOf(request, 'chat')
    if (!attachments) return updateSession(db, me, id, input)
    const session = await getSession(db, me, id)
    const access = await accessTo(me, input.projectId === undefined ? session.projectId : input.projectId)
    const named = await nameAttachments(db, me, access, attachments, session.attachments)
    return updateSession(db, me, id, input, named)
  })

  app.delete<IdRoute>(`${SESSIONS}/:id`, async (request, reply) => {
    const sessionId = idOf(request, 'chat')
    const { me, ...origin } = callerOf(request)
    // First, so that nobody can stop an answer of someone else.
    await getSession(db, me, sessionId)
    const answer = active.get(sessionId)
    answer?.controller.abort()
    // A change that the person approved is finished, and nothing is saved after the chat is gone.
    await answer?.ended
    await deleteSession(db, me, sessionId, (tx) =>
      // Without its title or project: a chat is private, also when it is gone.
      recordAudit(tx, {
        orgId: me.organization.id,
        actorId: me.user.id,
        client: clientOf(origin),
        action: 'chat.deleted',
        targetType: 'chat',
        targetId: sessionId,
        after: { authMethod: origin.authMethod },
      }),
    )
    return reply.code(204).send()
  })

  app.put<MessageRoute>(RATING, async (request) => {
    const input = parse(RateChatMessageInputSchema, request.body, 'Say whether the answer was good.')
    return rateMessage(db, request.me!, idOf(request, 'chat'), messageIdOf(request), input)
  })

  app.delete<MessageRoute>(RATING, async (request, reply) => {
    await unrateMessage(db, request.me!, idOf(request, 'chat'), messageIdOf(request))
    return reply.code(204).send()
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
    let end = () => {}
    const ended = new Promise<void>((resolve) => (end = resolve))
    active.set(sessionId, { controller, ended })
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
      end()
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
