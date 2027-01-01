// One answer of an assistant: it asks the model, runs the tools that only look things up or write the draft, and goes on
// until the model is done. A call that would change something is never run here. It becomes a card, and the answer ends.
// So does every call when the person wants to be asked first.
import {
  ChatSelectionSchema,
  DEFAULT_CHAT_TITLE,
  type AnswerApprovalInput,
  type ApprovalCard,
  type ChatMode,
  type ChatSelection,
  type ChatSession,
  type ChatSessionMessage,
  type ChatStreamEvent,
  type ChatUsage,
  type Me,
} from '@adlc/contracts'
import type { FastifyBaseLogger } from 'fastify'
import { AiError, ToolCallRefused, type ToolCall, type Usage } from '../ai/client.js'
import type { ModelSource } from '../ai/models.js'
import { chatClientOf } from '../audit/record.js'
import { findProjectById, type ProjectAccess } from '../auth/access.js'
import { chooseMemory, pinnedMemoryOf, type GivenMemory } from '../memory/given.js'
import { listPersonalMemory } from '../memory/personal.js'
import type { Db } from '../db/client.js'
import { describeFailure, HttpError, notFound } from '../errors.js'
import { McpProblem } from '../mcp/connections.js'
import type { Caller } from '../projects/service.js'
import { switchesOf } from '../tools/switches.js'
import { CARD_LIFETIME_MS, cardsOf, isSignedBy, refusedServers, signCard, type StoredCard } from './approvals.js'
import { assistantOf, type Assistant } from './assistants.js'
import { loadSetup, otherTools, type Setup } from './attached.js'
import { modelMessages, systemPrompt } from './prompt.js'
import { MIN_TOOLS, selectTools, type Ask } from './select/select.js'
import { serverFor } from './select/words.js'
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
import { PROPOSE_ATTACHMENT } from './tools/attach.js'
import { fromCard } from './tools/mcp.js'
import { offer, type OfferedTool } from './tools/platform.js'
import { REQUEST_TOOLS, requestedIn, requestTools } from './tools/request.js'
import { WebProblem } from '../web/page.js'
import { definitionOf, type ChatDeps, type ChatTool, type ToolContext } from './tools/tool.js'
import { chatToolsFor, findTool, isInEveryChat } from './toolset.js'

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
/** Some providers refuse a request with more. */
const MAX_REQUEST_TOOLS = 128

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
  // An admin may have switched it off since the model or the person got it.
  const { deps, caller } = context
  const problem = (await switchesOf(deps.db, caller.me.organization.id)).problem(tool)
  if (problem) return failed(problem)
  try {
    return {
      ok: true,
      content: storable(resultText({ ok: true, result: (await tool.run(context, checked.input)) ?? null })),
    }
  } catch (error) {
    if (error instanceof HttpError || error instanceof McpProblem || error instanceof WebProblem)
      return failed(storable(error.message))
    log.error({ failure: describeFailure(error), tool: tool.name }, 'A chat tool failed')
    return failed('Something went wrong.')
  }
}

/** Getting a tool looks nothing up and changes nothing. Calling it then needs what it always needs. */
const needsApproval = (tool: ChatTool, mode: ChatMode) =>
  tool.access === 'write' || (mode !== 'normal' && tool.name !== REQUEST_TOOLS)

/** Runs a tool without asking the person. A change is never made here, whatever the model sent. */
async function runNow(tool: ChatTool, context: ToolContext, args: string, mode: ChatMode, log: FastifyBaseLogger) {
  if (!needsApproval(tool, mode)) return run(tool, context, args, log)
  const checked = argumentsFor(tool, args)
  return failed(typeof checked === 'string' ? checked : 'This needs the approval of the person.')
}

/** What a card for a call says, or why there is none. The person would approve something that fails. */
async function labelFor(
  tool: ChatTool,
  context: ToolContext,
  args: string,
  log: FastifyBaseLogger,
): Promise<{ label: string } | { refused: string }> {
  const checked = argumentsFor(tool, args)
  if (typeof checked === 'string') return { refused: checked }
  if (!tool.cardLabel) return { label: tool.label }
  try {
    return { label: await tool.cardLabel(context, checked.input) }
  } catch (error) {
    if (error instanceof HttpError) return { refused: error.message }
    log.error({ failure: describeFailure(error), tool: tool.name }, 'A chat card failed')
    return { refused: 'Something went wrong.' }
  }
}

const UNKNOWN_TOOL = 'You cannot use this tool. Use only the tools you were given.'
const LEFT_OUT = 'This tool was left out to keep the request small. You have it now: call it again.'

/** Starts a clock that gives whole milliseconds. */
function clock(): () => number {
  const start = performance.now()
  return () => Math.round(performance.now() - start)
}

const chatCaller = (caller: Caller): Caller => ({ ...caller, client: chatClientOf(caller) })

/** The tool behind a card, whoever asked for it. */
const toolOfCard = (card: StoredCard): ChatTool | null =>
  card.server ? fromCard(card) : findTool(assistantOf(card.assistant), card.tool)

/** A card as the person sees it, signed for them. */
function presentCard(
  { deps, caller, sessionId }: Pick<TurnContext, 'deps' | 'caller' | 'sessionId'>,
  call: ToolCall,
  card: StoredCard,
): ApprovalCard | null {
  const tool = toolOfCard(card)
  const checked = tool && argumentsFor(tool, call.arguments)
  if (!checked || typeof checked === 'string') return null
  const signed = { sessionId, userId: caller.me.user.id, callId: call.id, arguments: call.arguments, card }
  return {
    callId: call.id,
    tool: card.tool,
    label: card.label,
    access: tool.access,
    server: card.server?.name ?? null,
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

async function runApproved(context: TurnContext, call: ToolCall, card: StoredCard) {
  const { deps, caller, log } = context
  const access = card.projectId === null ? null : await findProjectById(deps.db, caller.me, card.projectId)
  if (!access && card.projectId !== null) return failed('There is no such project.')
  const tool = toolOfCard(card)
  // The person's role may have changed since the card was made.
  const switches = await switchesOf(deps.db, caller.me.organization.id)
  const { info } = tool ? offer(tool, caller.me, access, switches) : { info: null }
  if (!tool || !info?.available) return failed(info?.reason ?? 'This action is no longer available.')
  // It is finished also when the person leaves, and so has no signal.
  return run(tool, { ...toolContextOf(context, access), signal: undefined }, call.arguments, log)
}

const toolContextOf = (
  { deps, caller, sessionId, signal, emit }: TurnContext,
  access: ProjectAccess | null,
): ToolContext => ({
  deps,
  caller: chatCaller(caller),
  sessionId,
  access,
  signal,
  onDraft: (draft) => emit({ type: 'draft', draft }),
})

const toolMessage = (toolCallId: string, content: string, ms: number | null) =>
  ({ role: 'tool', content, toolCallId, ...(ms === null ? {} : { metadata: { ms } }) }) as const

/** A provider that does not count tokens gives zeros. */
const usageOf = (model: string, usage: Usage | null, ms: number): ChatUsage => ({
  model,
  ...(usage && usage.promptTokens + usage.completionTokens > 0 ? usage : {}),
  ms,
})

/** What an assistant is given in this chat, or in a new one, without a search. The caller may see the project. */
export async function memoryOf(
  db: Db,
  me: Me,
  sessionId: string | null,
  projectId: string | null,
): Promise<GivenMemory> {
  const [project, own, ratings] = await Promise.all([
    projectId ? pinnedMemoryOf(db, projectId) : [],
    listPersonalMemory(db, me, { usedIn: sessionId }),
    sessionId ? listRatings(db, me, sessionId) : [],
  ])
  return chooseMemory({ project, own, ratings })
}

/** What one answer works with. */
interface Plan {
  session: ChatSession
  /** The model that the person picked, or else the one of the attached agent. Null for the default one. */
  model: string | null
  setup: Setup
  /** Notes that are not saved yet. */
  news: string[]
  /** The tools that were picked for this answer. Null without a selection: then all are offered. */
  selection: ChatSelection | null
  /** Whether the selection is not saved yet. */
  isNewSelection: boolean
  /** The provider refused a call of the model before. That is corrected once. */
  corrected: { tool: string | null } | null
}

async function planFor({ deps, caller, sessionId, signal, log }: TurnContext): Promise<Plan> {
  const { me } = caller
  const session = await getSession(deps.db, me, sessionId)
  const { projectId, mode, attachments } = session
  const access = projectId && attachments.length > 0 ? await findProjectById(deps.db, me, projectId) : null
  // Without tools there is no reason to ask an MCP server for its tools.
  const used = mode === 'chat' ? attachments.filter(({ kind }) => kind === 'agent' || kind === 'skill') : attachments
  const setup = await loadSetup(deps, me, access, used, signal)
  let { model } = session
  const { agent } = setup
  if (model === null && agent?.model) {
    model = await deps.models.find(me.organization.id, agent.model, log)
    if (!model)
      setup.notes.push(`The model of ${agent.name}, ${agent.model}, is not available here. The default is used.`)
  }
  const selection = { selection: null, isNewSelection: false }
  return { session, model, setup, news: [...setup.notes], ...selection, corrected: null }
}

/** All tools that the chat may use, each name once. In the mode `chat` there are none. */
async function toolsFor(db: Db, assistant: Assistant, me: Me, access: ProjectAccess | null, { session, setup }: Plan) {
  if (session.mode === 'chat') return { offered: [], usable: new Map<string, ChatTool>() }
  const switches = await switchesOf(db, me.organization.id)
  const own: OfferedTool[] = chatToolsFor(assistant, me, access, switches)
  const offered = [...own, ...setup.tools.map((tool) => offer(tool, me, access, switches))]
  const usable = new Map<string, ChatTool>()
  for (const { tool, info } of offered) {
    if (info.available && !usable.has(tool.name)) usable.set(tool.name, tool)
  }
  return { offered, usable }
}

/** The last thing that the person said, and what followed it. */
function sinceLastMessage(history: readonly ChatSessionMessage[]) {
  const at = history.map(({ role }) => role).lastIndexOf('user')
  return { at, since: history.slice(at + 1) }
}

/** A tool that was used a moment ago is likely to be needed again. */
const RECENT_TURNS = 3

/** The tools of one request: those that were picked, those that are always there, and a way to get the others. */
function offeredNow(
  { session, selection, corrected }: Plan,
  usable: ReadonlyMap<string, ChatTool>,
  history: readonly ChatSessionMessage[],
): Map<string, ChatTool> {
  const all = [...usable]
  if (!selection || selection.by === 'none') return new Map(all.slice(0, MAX_REQUEST_TOOLS))
  const asked = history.flatMap(({ role }, i) => (role === 'user' ? [i] : []))
  const recent = history.slice(asked.at(-RECENT_TURNS) ?? 0).flatMap(({ toolCalls }) => toolCalls)
  const requested = sinceLastMessage(history).since.flatMap(({ toolCalls }) =>
    toolCalls.flatMap(({ name, arguments: text }) => (name === REQUEST_TOOLS ? requestedIn(text) : [])),
  )
  const keep = new Set([
    ...selection.picked.map(({ name }) => name),
    ...recent.map(({ name }) => name),
    ...requested,
    ...session.attachments.flatMap(({ kind, id }) => (kind === 'tool' ? [id] : [])),
    ...(corrected?.tool ? [corrected.tool] : []),
  ])
  const isKept = (tool: ChatTool) => keep.has(tool.name) || isInEveryChat(tool)
  const kept = all.filter(([, tool]) => isKept(tool)).slice(0, MAX_REQUEST_TOOLS - 1)
  const names = new Set(kept.map(([name]) => name))
  const leftOut = all.flatMap(([name, tool]) => (names.has(name) ? [] : [tool]))
  return new Map(leftOut.length > 0 ? [...kept, [REQUEST_TOOLS, requestTools(leftOut)]] : kept)
}

/**
 * Picks the tools of an answer when there are many. It waits for the person when the message needs an MCP server that is
 * not attached. An answer that goes on after a card keeps what was picked.
 */
async function pickTools(context: TurnContext, plan: Plan): Promise<'ready' | 'awaiting_approval'> {
  const { deps, caller, sessionId, signal, emit, log } = context
  const { db } = deps
  const { me } = caller
  const { session } = plan
  if (session.mode === 'chat' || !session.selectTools) return 'ready'
  const history = await listMessages(db, me, sessionId)
  const { at, since } = sinceLastMessage(history)
  const question = history[at]
  if (!question) return 'ready'
  for (const { metadata } of since) {
    // A question about a server was answered since, so there is another choice now.
    if (!metadata?.selection || metadata.asksForServer) continue
    plan.selection = ChatSelectionSchema.safeParse(metadata.selection).data ?? null
    return 'ready'
  }

  const access = session.projectId ? await findProjectById(db, me, session.projectId) : null
  const { usable } = await toolsFor(db, assistantOf(session.assistant), me, access, plan)
  const isAttached = (name: string) => session.attachments.some(({ kind, id }) => kind === 'tool' && id === name)
  const tools = [...usable.values()].filter((tool) => !isInEveryChat(tool) && !isAttached(tool.name))
  const propose = usable.get(PROPOSE_ATTACHMENT)
  const refused = refusedServers(history)
  const others = propose
    ? (await otherTools(db, me, session.attachments)).filter(({ server }) => !refused.has(server!.id))
    : []

  let server: { id: string; name: string } | null
  if (tools.length < MIN_TOOLS) server = serverFor(question.content, tools, others)?.server ?? null
  else {
    const ask: Ask = async (system, prompt, stop) => {
      const { ai, model, id } = await deps.models.cheapest(me.organization.id, plan.model, log)
      const messages = [{ role: 'user', content: prompt }] as const
      const { text, usage } = await ai.chat({ system, messages, model, signal: stop })
      return { text, usage, model: id }
    }
    const before = history
      .slice(0, at)
      .flatMap(({ role, content }) => (role === 'assistant' && content ? [content] : []))
    const selected = await selectTools({
      ...{ tools, others, ask, signal },
      message: question.content,
      before: before.at(-1) ?? '',
    })
    ;({ selection: plan.selection, server } = selected)
    plan.isNewSelection = true
    emit({ type: 'selection', selection: selected.selection })
    const { by, picked, total, ms } = selected.selection
    log.info({ by, picked: picked.length, total, ms }, 'The tools of a chat answer were picked')
  }
  return server && propose ? askForServer(context, plan, access, propose, server) : 'ready'
}

/** Shows the card that attaches a server to this chat, as if the assistant had proposed it. */
async function askForServer(
  context: TurnContext,
  plan: Plan,
  access: ProjectAccess | null,
  propose: ChatTool,
  { id, name }: { id: string; name: string },
): Promise<'ready' | 'awaiting_approval'> {
  const { deps, caller, sessionId, emit, log } = context
  const reason = `Your message seems to need ${name}. Yes counts for this chat only.`
  const call = {
    id: `call_${crypto.randomUUID()}`,
    name: propose.name,
    arguments: JSON.stringify({ kind: 'mcp', id, reason }),
  }
  const named = await labelFor(propose, toolContextOf(context, access), call.arguments, log)
  // Something changed in between. The answer goes on without the server.
  if ('refused' in named) return 'ready'
  const card = newCard(propose, named.label, assistantOf(plan.session.assistant), access)
  const metadata = { ...newsOf(plan), asksForServer: true, cards: { [call.id]: card } }
  await appendMessages(deps.db, caller.me, sessionId, [{ role: 'assistant', content: '', toolCalls: [call], metadata }])
  emit({ type: 'tool_call', callId: call.id, tool: propose.name, label: card.label, arguments: call.arguments })
  const shown = presentCard(context, call, card)
  if (shown) emit({ type: 'approval_required', card: shown })
  return 'awaiting_approval'
}

const newCard = (tool: ChatTool, label: string, assistant: Assistant, access: ProjectAccess | null): StoredCard => ({
  tool: tool.name,
  label: storable(label),
  access: tool.access,
  ...(tool.server ? { server: tool.server } : {}),
  assistant: assistant.name,
  projectId: access?.project.id ?? null,
  projectKey: access?.project.key ?? null,
  expiresAt: new Date(Date.now() + CARD_LIFETIME_MS).toISOString(),
  status: 'pending',
})

/** Asks the model until it is done, waits for the person, or has used all its steps. */
async function answer(context: TurnContext): Promise<void> {
  const { signal, emit } = context
  const plan = await planFor(context)
  plan.news.forEach((text) => emit({ type: 'note', text }))
  if ((await pickTools(context, plan)) === 'awaiting_approval')
    return emit({ type: 'done', reason: 'awaiting_approval' })
  const { maxSteps } = assistantOf(plan.session.assistant)
  for (let step = 0; step < maxSteps; step++) {
    if (signal.aborted) return
    const next = await takeStep(context, plan)
    if (next !== 'continue') return emit({ type: 'done', reason: next })
  }
  emit({ type: 'done', reason: 'step_limit' })
}

/** What is not saved yet, for the metadata of the next message. */
function newsOf(plan: Plan) {
  const { news, selection, isNewSelection } = plan
  plan.isNewSelection = false
  return { ...(news.length > 0 ? { notes: news.splice(0) } : {}), ...(isNewSelection ? { selection } : {}) }
}

/** For the model, after its provider refused a call. It is part of this one request and is not saved. */
const correction = (tool: string | null) =>
  `\n\n## Your last call was refused\n\nYour last call${tool ? ` of ${tool}` : ''} did not run: it named a tool that you were not given, or its arguments did not fit. Call only the tools you have, with arguments that follow their schema, or answer without one.`

async function takeStep(context: TurnContext, plan: Plan): Promise<'continue' | 'complete' | 'awaiting_approval'> {
  const { deps, caller, sessionId, signal, emit, log } = context
  const { db } = deps
  const { me } = caller
  const { session, setup } = plan
  const { mode } = session
  const { ai, model, id: modelId } = await deps.models.choose(me.organization.id, plan.model)
  const assistant = assistantOf(session.assistant)
  const access = session.projectId ? await findProjectById(db, me, session.projectId) : null
  const { offered, usable } = await toolsFor(db, assistant, me, access, plan)
  const history = await listMessages(db, me, sessionId)
  const drafts = await listDrafts(db, me, sessionId)
  const memory = await memoryOf(db, me, sessionId, access?.project.id ?? null)
  let system = systemPrompt(assistant, me, access, offered, drafts, memory, { mode, setup })
  let given = offeredNow(plan, usable, history)
  let tools = [...given.values()].map(definitionOf)
  const messages = modelMessages(
    history,
    ai.contextWindow,
    system.length + JSON.stringify(tools).length,
    mode !== 'chat',
  )

  let text = ''
  let used: Usage | null = null
  const calls: ToolCall[] = []
  const time = clock()
  const ask = async () => {
    for await (const event of ai.streamChat({ system, messages, tools, signal, model })) {
      if (event.type === 'text') {
        text += event.text
        emit(event)
      } else if (event.type === 'tool_call') calls.push(event.call)
      else used = event.usage
    }
  }
  try {
    try {
      await ask()
    } catch (error) {
      if (!(error instanceof ToolCallRefused) || plan.corrected) throw error
      log.info('The provider refused a call of a tool, which is corrected once')
      plan.corrected = { tool: error.tool }
      given = offeredNow(plan, usable, history)
      tools = [...given.values()].map(definitionOf)
      // Its name comes from the model.
      system += correction(error.tool && given.has(error.tool) ? error.tool : null)
      calls.length = 0
      if (text) {
        text += '\n\n'
        emit({ type: 'text', text: '\n\n' })
      }
      await ask()
    }
  } catch (error) {
    // What the person has read stays in the conversation. Calls of an answer that was cut off are not run.
    if (text) {
      const metadata = { interrupted: true, usage: usageOf(modelId, used, time()), ...newsOf(plan) }
      const cut = { role: 'assistant', content: storable(text), metadata } as const
      await appendMessages(db, me, sessionId, [cut])
    }
    throw error
  }

  const usage = usageOf(modelId, used, time())
  const taken = new Set(history.flatMap(({ toolCalls }) => toolCalls.map(({ id }) => id)))
  const cards: Record<string, StoredCard> = {}
  const toolContext = toolContextOf(context, access)
  const planned: { call: ToolCall; tool: ChatTool | undefined; refused: string | null }[] = []
  for (const raw of calls) {
    const call = { id: storable(raw.id), name: storable(raw.name), arguments: storable(raw.arguments) }
    // Some providers use the same ids in every answer. An id must name one call, or an approval could mean another.
    if (taken.has(call.id)) call.id = `call_${crypto.randomUUID()}`
    taken.add(call.id)
    const tool = given.get(call.name)
    if (!tool || !needsApproval(tool, mode)) {
      planned.push({ call, tool, refused: null })
      continue
    }
    const named = await labelFor(tool, toolContext, call.arguments, log)
    planned.push({ call, tool, refused: 'refused' in named ? named.refused : null })
    if ('refused' in named) continue
    cards[call.id] = newCard(tool, named.label, assistant, access)
  }
  await appendMessages(db, me, sessionId, [
    {
      role: 'assistant',
      content: storable(text),
      toolCalls: planned.map(({ call }) => call),
      metadata: { usage, ...newsOf(plan), ...(Object.keys(cards).length > 0 ? { cards } : {}) },
    },
  ])

  for (const { call, tool, refused } of planned) {
    const { id: callId, name } = call
    emit({ type: 'tool_call', callId, tool: name, label: tool?.label ?? name, arguments: call.arguments })
    const card = cards[callId]
    if (card) {
      const shown = presentCard(context, call, card)
      if (shown) emit({ type: 'approval_required', card: shown })
      continue
    }
    const toolTime = clock()
    const result =
      refused !== null
        ? failed(refused)
        : tool
          ? await runNow(tool, toolContext, call.arguments, mode, log)
          : failed(usable.has(name) ? LEFT_OUT : UNKNOWN_TOOL)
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
