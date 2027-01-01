// Chat sessions, their messages and their drafts. A session is private to the person who started it: every call takes the caller, and
// a session of someone else is not found, the same as one that does not exist.
import {
  AppendChatMessageSchema,
  CreateChatSessionInputSchema,
  DRAFT_MAX_LENGTH,
  DRAFT_SCHEMAS,
  UpdateChatSessionInputSchema,
  type AppendChatMessage,
  type ChatAttachment,
  type ChatDraft,
  type ChatRating,
  type ChatSession,
  type ChatSessionMessage,
  type CreateChatSessionInput,
  type DraftKind,
  type DraftStatus,
  type Me,
  type UpdateChatSessionInput,
} from '@adlc/contracts'
import { and, asc, desc, eq, inArray, isNotNull, isNull, max, ne, sql } from 'drizzle-orm'
import { canViewProject } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { chatDrafts, chatMessages, chatRatings, chatSessions } from '../db/schema.js'
import { HttpError, notFound, parse } from '../errors.js'
import type { Transaction } from '../projects/service.js'
import { cardsOf, type StoredCard } from './approvals.js'

const MAX_LISTED_SESSIONS = 100

const toSession = (row: typeof chatSessions.$inferSelect): ChatSession => ({
  id: row.id,
  title: row.title,
  assistant: row.assistant,
  projectId: row.projectId,
  model: row.model,
  mode: row.mode,
  attachments: row.attachments,
  selectTools: row.selectTools,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  archivedAt: row.archivedAt?.toISOString() ?? null,
  pinnedAt: row.pinnedAt?.toISOString() ?? null,
})

const toMessage = (row: typeof chatMessages.$inferSelect): ChatSessionMessage => ({
  id: row.id,
  sessionId: row.sessionId,
  seq: row.seq,
  role: row.role,
  content: row.content,
  toolCalls: row.toolCalls,
  toolCallId: row.toolCallId,
  metadata: row.metadata,
  createdAt: row.createdAt.toISOString(),
})

const owned = (me: Me, id: string) =>
  and(eq(chatSessions.id, id), eq(chatSessions.userId, me.user.id), eq(chatSessions.orgId, me.organization.id))

const noSession = () => notFound('There is no such chat.')

async function findSession(db: Pick<Db, 'select'>, me: Me, id: string) {
  const [row] = await db.select().from(chatSessions).where(owned(me, id))
  if (!row) throw noSession()
  return row
}

/** A conversation can only be about a project the caller may see. */
async function checkProject(db: Db, me: Me, projectId: string | null | undefined): Promise<void> {
  if (projectId && !(await canViewProject(db, me, projectId))) throw notFound('There is no such project.')
}

/** `attachments` were checked by the caller (attached.ts). The same goes for `updateSession`. */
export async function createSession(
  db: Db,
  me: Me,
  input: Omit<CreateChatSessionInput, 'attachments'> = {},
  attachments: ChatAttachment[] = [],
): Promise<ChatSession> {
  const values = parse(CreateChatSessionInputSchema, input)
  await checkProject(db, me, values.projectId)
  const [row] = await db
    .insert(chatSessions)
    .values({ ...values, attachments, orgId: me.organization.id, userId: me.user.id })
    .returning()
  return toSession(row!)
}

/** The caller's sessions that are not archived: the pinned ones, then the last used first. */
export async function listSessions(db: Db, me: Me): Promise<ChatSession[]> {
  const rows = await db
    .select()
    .from(chatSessions)
    .where(
      and(
        eq(chatSessions.userId, me.user.id),
        eq(chatSessions.orgId, me.organization.id),
        isNull(chatSessions.archivedAt),
      ),
    )
    .orderBy(desc(isNotNull(chatSessions.pinnedAt)), desc(chatSessions.updatedAt), desc(chatSessions.id))
    .limit(MAX_LISTED_SESSIONS)
  return rows.map(toSession)
}

/** Every chat of the person about a project, the last used first. Only what is needed to name and pick one. */
export async function listProjectChats(db: Db, me: Me, projectId: string) {
  return (
    await db
      .select({
        id: chatSessions.id,
        title: chatSessions.title,
        assistant: chatSessions.assistant,
        archivedAt: chatSessions.archivedAt,
      })
      .from(chatSessions)
      .where(
        and(
          eq(chatSessions.userId, me.user.id),
          eq(chatSessions.orgId, me.organization.id),
          eq(chatSessions.projectId, projectId),
        ),
      )
      .orderBy(desc(chatSessions.updatedAt), desc(chatSessions.id))
  ).map(({ archivedAt, ...chat }) => ({ ...chat, isArchived: archivedAt !== null }))
}

export async function getSession(db: Db, me: Me, id: string): Promise<ChatSession> {
  return toSession(await findSession(db, me, id))
}

export async function updateSession(
  db: Db,
  me: Me,
  id: string,
  input: Omit<UpdateChatSessionInput, 'attachments'>,
  attachments?: ChatAttachment[],
): Promise<ChatSession> {
  const { archived, pinned, ...changes } = parse(UpdateChatSessionInputSchema.omit({ attachments: true }), input)
  await checkProject(db, me, changes.projectId)
  const [row] = await db
    .update(chatSessions)
    .set({
      ...changes,
      ...(attachments && { attachments }),
      ...(changes.projectId === undefined
        ? {}
        : {
            projectSince: sql`case when ${chatSessions.projectId} is distinct from ${changes.projectId}::uuid then clock_timestamp() else ${chatSessions.projectSince} end`,
          }),
      ...(archived === undefined ? {} : { archivedAt: archived ? sql`now()` : null }),
      ...(pinned === undefined ? {} : { pinnedAt: pinned ? sql`now()` : null }),
      // Pinning is no use of the chat: without the pin it is back where it was.
      ...(pinned !== undefined && Object.keys(input).length === 1 && !attachments ? {} : { updatedAt: sql`now()` }),
    })
    .where(owned(me, id))
    .returning()
  if (!row) throw noSession()
  return toSession(row)
}

/** Deletes a session for good, with its messages, drafts and ratings. `record` belongs to the same transaction. */
export async function deleteSession(
  db: Db,
  me: Me,
  id: string,
  record: (tx: Transaction, session: ChatSession) => Promise<void>,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.delete(chatSessions).where(owned(me, id)).returning()
    if (!row) throw noSession()
    await record(tx, toSession(row))
  })
}

/** The messages of a session, in the order they were added. */
export async function listMessages(db: Db, me: Me, sessionId: string): Promise<ChatSessionMessage[]> {
  await findSession(db, me, sessionId)
  const rows = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.sessionId, sessionId))
    .orderBy(asc(chatMessages.seq))
  return rows.map(toMessage)
}

/** Adds messages at the end of a session, all or none. */
export async function appendMessages(
  db: Db,
  me: Me,
  sessionId: string,
  input: readonly AppendChatMessage[],
): Promise<ChatSessionMessage[]> {
  const messages = input.map((message) => parse(AppendChatMessageSchema, message))
  return db.transaction(async (tx) => {
    await lockSession(tx, me, sessionId)
    return append(tx, sessionId, messages)
  })
}

/** The lock makes changes of one session happen one after the other, so each message gets its own position. */
async function lockSession(tx: Transaction, me: Me, sessionId: string) {
  const [session] = await tx.select().from(chatSessions).where(owned(me, sessionId)).for('update')
  if (!session) throw noSession()
  return session
}

async function append(
  tx: Transaction,
  sessionId: string,
  messages: readonly AppendChatMessage[],
): Promise<ChatSessionMessage[]> {
  if (messages.length === 0) return []
  const [last] = await tx
    .select({ seq: max(chatMessages.seq) })
    .from(chatMessages)
    .where(eq(chatMessages.sessionId, sessionId))
  const first = (last?.seq ?? 0) + 1
  const rows = await tx
    .insert(chatMessages)
    .values(messages.map((message, i) => ({ ...message, sessionId, seq: first + i })))
    .returning()
  await tx
    .update(chatSessions)
    .set({ updatedAt: sql`clock_timestamp()` })
    .where(eq(chatSessions.id, sessionId))
  return rows.sort((a, b) => a.seq - b.seq).map(toMessage)
}

/** The messages of a locked session that hold a card without an answer. */
async function withOpenCards(tx: Transaction, sessionId: string) {
  const rows = await tx
    .select()
    .from(chatMessages)
    .where(and(eq(chatMessages.sessionId, sessionId), eq(chatMessages.role, 'assistant')))
    .orderBy(asc(chatMessages.seq))
  return rows.filter(({ metadata }) => Object.values(cardsOf(metadata)).some(({ status }) => status === 'pending'))
}

const saveCards = (tx: Transaction, message: typeof chatMessages.$inferSelect, cards: Record<string, StoredCard>) =>
  tx
    .update(chatMessages)
    .set({ metadata: { ...message.metadata, cards } })
    .where(eq(chatMessages.id, message.id))

/** What the person says next. Cards that still wait for an answer are rejected, so the conversation can go on. */
export async function addUserMessage(
  db: Db,
  me: Me,
  sessionId: string,
  content: string,
  rejection: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockSession(tx, me, sessionId)
    const answers: AppendChatMessage[] = []
    for (const message of await withOpenCards(tx, sessionId)) {
      const cards = { ...cardsOf(message.metadata) }
      for (const [callId, card] of Object.entries(cards)) {
        if (card.status !== 'pending') continue
        cards[callId] = { ...card, status: 'rejected' }
        answers.push({ role: 'tool', content: rejection, toolCallId: callId })
      }
      await saveCards(tx, message, cards)
    }
    await append(tx, sessionId, [...answers, { role: 'user', content }])
  })
}

/** Records the answer to a card. Only the first answer counts, so one approval never makes a change twice. */
export async function answerCard(
  db: Db,
  me: Me,
  sessionId: string,
  callId: string,
  status: 'approved' | 'rejected',
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockSession(tx, me, sessionId)
    for (const message of await withOpenCards(tx, sessionId)) {
      const cards = cardsOf(message.metadata)
      const card = cards[callId]
      if (card?.status !== 'pending') continue
      await saveCards(tx, message, { ...cards, [callId]: { ...card, status } })
      return
    }
    throw new HttpError(409, 'already_answered', 'This card was already answered.')
  })
}

// Other chats of the same person in the same project, for the tools of an assistant.

const otherChats = (me: Me, projectId: string, sessionId: string) =>
  and(
    eq(chatSessions.userId, me.user.id),
    eq(chatSessions.orgId, me.organization.id),
    eq(chatSessions.projectId, projectId),
    ne(chatSessions.id, sessionId),
  )

/** The last used first. */
export function listOtherChats(
  db: Db,
  me: Me,
  projectId: string,
  sessionId: string,
  limit: number,
): Promise<{ id: string; title: string; updatedAt: Date }[]> {
  return db
    .select({ id: chatSessions.id, title: chatSessions.title, updatedAt: chatSessions.updatedAt })
    .from(chatSessions)
    .where(and(otherChats(me, projectId, sessionId), isNull(chatSessions.archivedAt)))
    .orderBy(desc(chatSessions.updatedAt), desc(chatSessions.id))
    .limit(limit)
}

/** What was said in another chat while it was about this project, without what its tools gave. */
export async function readOtherChat(db: Db, me: Me, projectId: string, sessionId: string, id: string) {
  const [session] = await db
    .select({ title: chatSessions.title, since: chatSessions.projectSince })
    .from(chatSessions)
    .where(and(otherChats(me, projectId, sessionId), eq(chatSessions.id, id)))
  if (!session) throw notFound('There is no other chat with this id in this project.')
  const { title, since } = session
  // The chat can have been about another project before. An answer belongs to its question.
  let isAbout = since === null
  const messages = (await listMessages(db, me, id)).flatMap(({ role, content, createdAt }) => {
    if (role === 'user' && since) isAbout = Date.parse(createdAt) > since.getTime()
    return role !== 'tool' && isAbout && content.trim() ? [{ role, text: content }] : []
  })
  return { title, messages }
}

// Ratings. The notes are the memory of a chat: taking a rating back also takes its note away.

/** What the person said about the answers of a session, the oldest first. */
export async function listRatings(db: Db, me: Me, sessionId: string): Promise<ChatRating[]> {
  await findSession(db, me, sessionId)
  return db
    .select({ messageId: chatRatings.messageId, rating: chatRatings.rating, note: chatRatings.note })
    .from(chatRatings)
    .where(eq(chatRatings.sessionId, sessionId))
    .orderBy(asc(chatRatings.updatedAt), asc(chatRatings.messageId))
}

const noAnswer = () => notFound('There is no such answer.')

export async function rateMessage(
  db: Db,
  me: Me,
  sessionId: string,
  messageId: string,
  { rating, note }: { rating: ChatRating['rating']; note: string | null },
): Promise<ChatRating> {
  await findSession(db, me, sessionId)
  const isAnswer = and(
    eq(chatMessages.id, messageId),
    eq(chatMessages.sessionId, sessionId),
    eq(chatMessages.role, 'assistant'),
  )
  const [message] = await db.select({ id: chatMessages.id }).from(chatMessages).where(isAnswer)
  if (!message) throw noAnswer()
  const said = { rating, note: note || null }
  await db
    .insert(chatRatings)
    .values({ messageId, sessionId, ...said })
    .onConflictDoUpdate({ target: chatRatings.messageId, set: { ...said, updatedAt: sql`clock_timestamp()` } })
  return { messageId, ...said }
}

/** Takes back what the person said. When there was nothing, nothing changes. */
export async function unrateMessage(db: Db, me: Me, sessionId: string, messageId: string): Promise<void> {
  await findSession(db, me, sessionId)
  await db.delete(chatRatings).where(and(eq(chatRatings.messageId, messageId), eq(chatRatings.sessionId, sessionId)))
}

// Drafts.

type DraftRow = typeof chatDrafts.$inferSelect
type DraftData = DraftRow['data']

/** Why a draft cannot be submitted as it is. */
export function draftProblems(kind: DraftKind, data: unknown): string[] {
  const result = DRAFT_SCHEMAS[kind].safeParse(data)
  if (result.success) return []
  return result.error.issues.map(({ path, message }) => (path.length ? `${path.join('.')}: ${message}` : message))
}

const toDraft = (row: DraftRow): ChatDraft => ({
  id: row.id,
  sessionId: row.sessionId,
  kind: row.kind,
  projectId: row.projectId,
  data: row.data,
  problems: draftProblems(row.kind, row.data),
  version: row.version,
  status: row.status,
  result: row.result,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
})

/** The database refuses a null character and half a surrogate pair. */
function assertStorable(data: DraftData): void {
  const json = JSON.stringify(data)
  if (json.length > DRAFT_MAX_LENGTH || /\\u(0000|d[89a-f][0-9a-f]{2})/.test(json)) {
    throw new HttpError(400, 'invalid_request', 'This draft is too large, or holds characters that cannot be saved.')
  }
}

const draftBusy = () => new HttpError(409, 'draft_closed', 'This draft is already submitted or discarded.')
const draftChanged = () =>
  new HttpError(409, 'version_conflict', 'The draft changed since you loaded it. Review it again.')

/** The drafts of a session, the newest first. */
export async function listDrafts(db: Db, me: Me, sessionId: string): Promise<ChatDraft[]> {
  await findSession(db, me, sessionId)
  const rows = await db
    .select()
    .from(chatDrafts)
    .where(eq(chatDrafts.sessionId, sessionId))
    .orderBy(desc(chatDrafts.createdAt), desc(chatDrafts.id))
  return rows.map(toDraft)
}

/** Replaces the open draft of a kind, or starts one. */
export async function saveDraft(
  db: Db,
  me: Me,
  sessionId: string,
  kind: DraftKind,
  { projectId, data }: { projectId: string | null; data: DraftData },
): Promise<ChatDraft> {
  assertStorable(data)
  return db.transaction(async (tx) => {
    await lockSession(tx, me, sessionId)
    const isCurrent = and(
      eq(chatDrafts.sessionId, sessionId),
      eq(chatDrafts.kind, kind),
      inArray(chatDrafts.status, ['open', 'submitting']),
    )
    const [current] = await tx.select().from(chatDrafts).where(isCurrent).for('update')
    if (current?.status === 'submitting') {
      throw new HttpError(409, 'draft_closed', 'The person is submitting this draft right now.')
    }
    const [row] = current
      ? await tx
          .update(chatDrafts)
          .set({ projectId, data, version: current.version + 1, updatedAt: sql`now()` })
          .where(eq(chatDrafts.id, current.id))
          .returning()
      : await tx.insert(chatDrafts).values({ sessionId, kind, projectId, data }).returning()
    return toDraft(row!)
  })
}

interface DraftChange {
  /** The version the caller saw. Left out when it does not matter. */
  version?: number
  /** The statuses the draft may have now. */
  from: readonly DraftStatus[]
  set: Partial<Pick<DraftRow, 'data' | 'status' | 'result'>>
}

/** Changes a draft of the caller, if it still is as they saw it. */
export async function changeDraft(db: Db, me: Me, id: string, { version, from, set }: DraftChange): Promise<ChatDraft> {
  if (set.data) assertStorable(set.data)
  return db.transaction(async (tx) => {
    const [found] = await tx
      .select({ draft: chatDrafts })
      .from(chatDrafts)
      .innerJoin(chatSessions, eq(chatSessions.id, chatDrafts.sessionId))
      .where(
        and(eq(chatDrafts.id, id), eq(chatSessions.userId, me.user.id), eq(chatSessions.orgId, me.organization.id)),
      )
      .for('update', { of: chatDrafts })
    if (!found) throw notFound('There is no such draft.')
    const { draft } = found
    if (!from.includes(draft.status)) throw draftBusy()
    if (version !== undefined && version !== draft.version) throw draftChanged()
    const [row] = await tx
      .update(chatDrafts)
      .set({ ...set, ...(set.data ? { version: draft.version + 1 } : {}), updatedAt: sql`now()` })
      .where(eq(chatDrafts.id, id))
      .returning()
    return toDraft(row!)
  })
}

/** Replaces the metadata of one message, such as a card that was answered. */
export async function setMessageMetadata(
  db: Db,
  me: Me,
  sessionId: string,
  messageId: string,
  metadata: Record<string, unknown> | null,
): Promise<ChatSessionMessage> {
  await findSession(db, me, sessionId)
  const [row] = await db
    .update(chatMessages)
    .set({ metadata })
    .where(and(eq(chatMessages.id, messageId), eq(chatMessages.sessionId, sessionId)))
    .returning()
  if (!row) throw notFound('There is no such message.')
  return toMessage(row)
}
