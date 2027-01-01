// One answer of an assistant: it asks the model, runs the tools that only look things up or write the draft, and goes on
// until the model is done. A call that would change something is never run here. It becomes a card, and the answer ends.
import {
  DEFAULT_CHAT_TITLE,
  type AnswerApprovalInput,
  type ApprovalCard,
  type ChatSession,
  type ChatSessionMessage,
  type ChatStreamEvent,
  type ChatUsage,
  type Me,
} from '@adlc/contracts'
import type { FastifyBaseLogger } from 'fastify'
import { AiError, type ToolCall, type Usage } from '../ai/client.js'
import type { ModelSource } from '../ai/models.js'
import { chatClientOf } from '../audit/record.js'
import { findProjectById } from '../auth/access.js'
import { chooseMemory, pinnedMemoryOf, type GivenMemory } from '../memory/given.js'
import { listPersonalMemory } from '../memory/personal.js'
import type { Db } from '../db/client.js'
import { describeFailure, HttpError, notFound } from '../errors.js'
import type { Caller } from '../projects/service.js'
import { CARD_LIFETIME_MS, cardsOf, isSignedBy, signCard, type StoredCard } from './approvals.js'
import { assistantOf } from './assistants.js'
import { modelMessages, systemPrompt } from './prompt.js'
import {
  addUserMessage,
  answerCard,
  appendMessages,
  getSession,
  listDrafts,
  listMessages,
  listRatings,
  updateSession,
} from './store.js'
import { definitionOf, type ChatDeps, type ChatTool, type ToolContext } from './tools/tool.js'
import { chatToolsFor, toolsFor } from './toolset.js'

export interface EngineDeps extends ChatDeps {
  /** Finds the provider of the model that a chat uses. */
  models: ModelSource
  approvalKey: Buffer
}

export interface TurnContext {
  deps: EngineDeps
  caller: Caller
  sessionId: string
  /** Aborted when the person leaves. */
  signal: AbortSignal
  emit: (event: ChatStreamEvent) => void
  log: FastifyBaseLogger
}

const MAX_RESULT_CHARS = 24_000
const MAX_TITLE_CHARS = 60

/** Personal details the model does not need. */
const PRIVATE_FIELDS = new Set(['email', 'avatarUrl'])

/** The database refuses a null character and half a surrogate pair. */
const storable = (text: string) =>
  text.replaceAll('\0', '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd')

function resultText(value: unknown): string {
  const json = JSON.stringify(value, (key, field: unknown) => (PRIVATE_FIELDS.has(key) ? undefined : field))
  return json.length > MAX_RESULT_CHARS ? `${json.slice(0, MAX_RESULT_CHARS)}... [cut: ask for less]` : json
}

const failed = (error: string) => ({ ok: false, content: JSON.stringify({ ok: false, error }) })
const REJECTED = 'The person did not approve this. Nothing was changed.'
export const rejection = (reason?: string) => failed(reason ? `${REJECTED} They said: ${reason}` : REJECTED).content

/** The arguments of a call, checked. A string says what is wrong with them, for the model. */
function argumentsFor(tool: ChatTool, text: string): { input: never } | string {
  let json: unknown
  try {
    json = JSON.parse(text || '{}')
  } catch {
    return 'The arguments are not valid JSON.'
  }
  const result = tool.input.safeParse(json)
  if (result.success) return { input: result.data as never }
  const problems = result.error.issues.map(({ path, message }) => `${path.map(String).join('.')}: ${message}`)
  return `The arguments are not valid. ${problems.join(' ')}`
}

/** Runs a tool. A refusal becomes a result, so that the assistant can explain it. */
async function run(tool: ChatTool, context: ToolContext, args: string, log: FastifyBaseLogger) {
  const checked = argumentsFor(tool, args)
  if (typeof checked === 'string') return failed(checked)
  try {
    return {
      ok: true,
      content: storable(resultText({ ok: true, result: (await tool.run(context, checked.input)) ?? null })),
    }
  } catch (error) {
    if (error instanceof HttpError) return failed(error.message)
    log.error({ failure: describeFailure(error), tool: tool.name }, 'A chat tool failed')
    return failed('Something went wrong.')
  }
}

/** Runs a tool without asking the person. A change is never made here, whatever the model sent. */
async function runNow(tool: ChatTool, context: ToolContext, args: string, log: FastifyBaseLogger) {
  if (tool.access !== 'write') return run(tool, context, args, log)
  const checked = argumentsFor(tool, args)
  return failed(typeof checked === 'string' ? checked : 'This needs the approval of the person.')
}

const UNKNOWN_TOOL = 'You cannot use this tool. Use only the tools you were given.'

/** Starts a clock that gives whole milliseconds. */
function clock(): () => number {
  const start = performance.now()
  return () => Math.round(performance.now() - start)
}

const chatCaller = (caller: Caller): Caller => ({ ...caller, client: chatClientOf(caller) })

/** A card as the person sees it, signed for them. */
function presentCard(
  { deps, caller, sessionId }: Pick<TurnContext, 'deps' | 'caller' | 'sessionId'>,
  call: ToolCall,
  card: StoredCard,
): ApprovalCard | null {
  const tool = toolsFor(assistantOf(card.assistant), caller.me, null).find(({ info }) => info.name === card.tool)?.tool
  const checked = tool && argumentsFor(tool, call.arguments)
  if (!checked || typeof checked === 'string') return null
  const signed = { sessionId, userId: caller.me.user.id, callId: call.id, arguments: call.arguments, card }
  return {
    callId: call.id,
    tool: card.tool,
    label: card.label,
    input: checked.input,
    projectKey: card.projectKey,
    expiresAt: card.expiresAt,
    signature: signCard(deps.approvalKey, signed),
  }
}

/** The cards of a session that wait for an answer. */
export function openCards(
  context: Pick<TurnContext, 'deps' | 'caller' | 'sessionId'>,
  messages: readonly ChatSessionMessage[],
): ApprovalCard[] {
  return messages.flatMap(({ toolCalls, metadata }) =>
    toolCalls.flatMap((call) => {
      const card = cardsOf(metadata)[call.id]
      return (card?.status === 'pending' && presentCard(context, call, card)) || []
    }),
  )
}

/** The person said something. Throws before the first event when it cannot be answered. */
export async function startTurn(context: TurnContext, content: string): Promise<() => Promise<void>> {
  const { deps, caller, sessionId } = context
  const session = await getSession(deps.db, caller.me, sessionId)
  await deps.models.choose(caller.me.organization.id, session.model)
  const text = storable(content)
  await addUserMessage(deps.db, caller.me, sessionId, text, rejection())
  if (session.title === DEFAULT_CHAT_TITLE) {
    const line = text.replace(/\s+/g, ' ').trim()
    const title = line.length > MAX_TITLE_CHARS ? `${[...line].slice(0, MAX_TITLE_CHARS - 3).join('')}...` : line
    await updateSession(deps.db, caller.me, sessionId, { title })
  }
  return () => answer(context)
}

/** The person answered a card. This is the only place where a change an assistant asked for is made. */
export async function startAnswer(
  context: TurnContext,
  { callId, signature, approved, reason }: AnswerApprovalInput,
): Promise<() => Promise<void>> {
  const { deps, caller, sessionId, emit, log } = context
  const { db } = deps
  // Before the change is made, because the assistant has to say what came of it.
  await deps.models.choose(caller.me.organization.id, (await getSession(db, caller.me, sessionId)).model)
  const messages = await listMessages(db, caller.me, sessionId)
  const message = messages.find(({ metadata }) => Object.hasOwn(cardsOf(metadata), callId))
  const call = message?.toolCalls.find(({ id }) => id === callId)
  if (!message || !call) throw notFound('There is no such card.')
  const card = cardsOf(message.metadata)[callId]!
  const signed = { sessionId, userId: caller.me.user.id, callId, arguments: call.arguments, card }
  if (!isSignedBy(deps.approvalKey, signed, signature)) {
    throw new HttpError(403, 'invalid_signature', 'This card is not valid. Reload the chat and try again.')
  }
  if (approved && card.status === 'pending' && Date.parse(card.expiresAt) <= Date.now()) {
    throw new HttpError(409, 'approval_expired', 'This card is too old to approve. Ask the assistant again.')
  }
  await answerCard(db, caller.me, sessionId, callId, approved ? 'approved' : 'rejected')

  return async () => {
    const time = clock()
    const result = approved ? await runApproved(context, call, card) : { ok: false, content: rejection(reason) }
    const ms = time()
    // Saved even when the person has left: the change is made.
    await appendMessages(db, caller.me, sessionId, [toolMessage(callId, result.content, approved ? ms : null)])
    emit({ type: 'tool_result', callId, tool: card.tool, ok: result.ok, content: result.content, ms })
    log.info({ tool: card.tool, approved, ok: result.ok }, 'A chat card was answered')
    const others = openCards(context, await listMessages(db, caller.me, sessionId))
    if (others.length > 0) emit({ type: 'done', reason: 'awaiting_approval' })
    else await answer(context)
  }
}

async function runApproved({ deps, caller, sessionId, log }: TurnContext, call: ToolCall, card: StoredCard) {
  const access = await findProjectById(deps.db, caller.me, card.projectId)
  if (!access) return failed('There is no such project.')
  // The person's role may have changed since the card was made.
  const offered = toolsFor(assistantOf(card.assistant), caller.me, access).find(({ info }) => info.name === card.tool)
  if (!offered?.info.available) return failed(offered?.info.reason ?? 'This action is no longer available.')
  return run(offered.tool, { deps, caller: chatCaller(caller), sessionId, access }, call.arguments, log)
}

const toolMessage = (toolCallId: string, content: string, ms: number | null) =>
  ({ role: 'tool', content, toolCallId, ...(ms === null ? {} : { metadata: { ms } }) }) as const

/** A provider that does not count tokens gives zeros. */
const usageOf = (model: string, usage: Usage | null, ms: number): ChatUsage => ({
  model,
  ...(usage && usage.promptTokens + usage.completionTokens > 0 ? usage : {}),
  ms,
})

/** What an assistant is given in this chat without a search. The caller may see the project. */
export async function memoryOf(db: Db, me: Me, sessionId: string, projectId: string | null): Promise<GivenMemory> {
  const [project, own, ratings] = await Promise.all([
    projectId ? pinnedMemoryOf(db, projectId) : [],
    listPersonalMemory(db, me, { usedIn: sessionId }),
    listRatings(db, me, sessionId),
  ])
  return chooseMemory({ project, own, ratings })
}

/** Asks the model until it is done, waits for the person, or has used all its steps. */
async function answer(context: TurnContext): Promise<void> {
  const { deps, caller, sessionId, signal, emit } = context
  const session = await getSession(deps.db, caller.me, sessionId)
  const { maxSteps } = assistantOf(session.assistant)
  for (let step = 0; step < maxSteps; step++) {
    if (signal.aborted) return
    const next = await takeStep(context, session)
    if (next !== 'continue') return emit({ type: 'done', reason: next })
  }
  emit({ type: 'done', reason: 'step_limit' })
}

async function takeStep(
  context: TurnContext,
  session: ChatSession,
): Promise<'continue' | 'complete' | 'awaiting_approval'> {
  const { deps, caller, sessionId, signal, emit, log } = context
  const { db } = deps
  const { me } = caller
  const { ai, model, id: modelId } = await deps.models.choose(me.organization.id, session.model)
  const assistant = assistantOf(session.assistant)
  const access = session.projectId ? await findProjectById(db, me, session.projectId) : null
  const offered = chatToolsFor(assistant, me, access)
  const usable = new Map(offered.filter(({ info }) => info.available).map(({ tool }) => [tool.name, tool]))
  const history = await listMessages(db, me, sessionId)
  const drafts = await listDrafts(db, me, sessionId)
  const memory = await memoryOf(db, me, sessionId, access?.project.id ?? null)
  const system = systemPrompt(assistant, me, access, offered, drafts, memory)
  const tools = [...usable.values()].map(definitionOf)
  const messages = modelMessages(history, ai.contextWindow, system.length + JSON.stringify(tools).length)

  let text = ''
  let used: Usage | null = null
  const calls: ToolCall[] = []
  const time = clock()
  try {
    for await (const event of ai.streamChat({ system, messages, tools, signal, model })) {
      if (event.type === 'text') {
        text += event.text
        emit(event)
      } else if (event.type === 'tool_call') calls.push(event.call)
      else used = event.usage
    }
  } catch (error) {
    // What the person has read stays in the conversation. Calls of an answer that was cut off are not run.
    if (text) {
      const metadata = { interrupted: true, usage: usageOf(modelId, used, time()) }
      const cut = { role: 'assistant', content: storable(text), metadata } as const
      await appendMessages(db, me, sessionId, [cut])
    }
    throw error
  }

  const usage = usageOf(modelId, used, time())
  const taken = new Set(history.flatMap(({ toolCalls }) => toolCalls.map(({ id }) => id)))
  const cards: Record<string, StoredCard> = {}
  const planned = calls.map((raw) => {
    const call = { id: storable(raw.id), name: storable(raw.name), arguments: storable(raw.arguments) }
    // Some providers use the same ids in every answer. An id must name one call, or an approval could mean another.
    if (taken.has(call.id)) call.id = `call_${crypto.randomUUID()}`
    taken.add(call.id)
    const tool = usable.get(call.name)
    // A call with arguments that cannot work gets no card: the person would approve something that fails.
    if (tool?.access === 'write' && typeof argumentsFor(tool, call.arguments) !== 'string') {
      cards[call.id] = {
        tool: tool.name,
        label: tool.label,
        assistant: assistant.name,
        projectId: access!.project.id,
        projectKey: access!.project.key,
        expiresAt: new Date(Date.now() + CARD_LIFETIME_MS).toISOString(),
        status: 'pending',
      }
    }
    return { call, tool }
  })
  await appendMessages(db, me, sessionId, [
    {
      role: 'assistant',
      content: storable(text),
      toolCalls: planned.map(({ call }) => call),
      metadata: { usage, ...(planned.some(({ call }) => cards[call.id]) ? { cards } : {}) },
    },
  ])

  for (const { call, tool } of planned) {
    const { id: callId, name } = call
    emit({ type: 'tool_call', callId, tool: name, label: tool?.label ?? name, arguments: call.arguments })
    const card = cards[callId]
    if (card) {
      const shown = presentCard(context, call, card)
      if (shown) emit({ type: 'approval_required', card: shown })
      continue
    }
    const onDraft: ToolContext['onDraft'] = (draft) => emit({ type: 'draft', draft })
    const toolContext: ToolContext = { deps, caller: chatCaller(caller), sessionId, access, onDraft }
    const toolTime = clock()
    const result = tool ? await runNow(tool, toolContext, call.arguments, log) : failed(UNKNOWN_TOOL)
    const ms = toolTime()
    await appendMessages(db, me, sessionId, [toolMessage(callId, result.content, ms)])
    emit({ type: 'tool_result', callId, tool: name, ok: result.ok, content: result.content, ms })
  }
  if (Object.keys(cards).length > 0) return 'awaiting_approval'
  return planned.length > 0 ? 'continue' : 'complete'
}

/** What the person is told when an answer fails. The messages of the AI client hold nothing secret. */
export function failureEvent(error: unknown): ChatStreamEvent {
  if (error instanceof HttpError) return { type: 'error', error: error.code, message: error.message }
  if (error instanceof AiError) return { type: 'error', error: `ai_${error.code}`, message: error.message }
  return { type: 'error', error: 'internal_error', message: 'Something went wrong. Try again.' }
}
