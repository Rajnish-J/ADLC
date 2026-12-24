// Chat sessions and their messages. A session is private to the person who started it: every call takes the caller, and
// a session of someone else is not found, the same as one that does not exist.
import {
  AppendChatMessageSchema,
  CreateChatSessionInputSchema,
  UpdateChatSessionInputSchema,
  type AppendChatMessage,
  type ChatSession,
  type ChatSessionMessage,
  type CreateChatSessionInput,
  type Me,
  type UpdateChatSessionInput,
} from '@adlc/contracts'
import { and, asc, desc, eq, isNull, max, sql } from 'drizzle-orm'
import { canViewProject } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { chatMessages, chatSessions } from '../db/schema.js'
import { notFound, parse } from '../errors.js'

const MAX_LISTED_SESSIONS = 100

const toSession = (row: typeof chatSessions.$inferSelect): ChatSession => ({
  id: row.id,
  title: row.title,
  assistant: row.assistant,
  projectId: row.projectId,
  model: row.model,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  archivedAt: row.archivedAt?.toISOString() ?? null,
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

export async function createSession(db: Db, me: Me, input: CreateChatSessionInput = {}): Promise<ChatSession> {
  const values = parse(CreateChatSessionInputSchema, input)
  await checkProject(db, me, values.projectId)
  const [row] = await db
    .insert(chatSessions)
    .values({ ...values, orgId: me.organization.id, userId: me.user.id })
    .returning()
  return toSession(row!)
}

/** The caller's sessions that are not archived, the last used first. */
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
    .orderBy(desc(chatSessions.updatedAt), desc(chatSessions.id))
    .limit(MAX_LISTED_SESSIONS)
  return rows.map(toSession)
}

export async function getSession(db: Db, me: Me, id: string): Promise<ChatSession> {
  return toSession(await findSession(db, me, id))
}

export async function updateSession(db: Db, me: Me, id: string, input: UpdateChatSessionInput): Promise<ChatSession> {
  const { archived, ...changes } = parse(UpdateChatSessionInputSchema, input)
  await checkProject(db, me, changes.projectId)
  const [row] = await db
    .update(chatSessions)
    .set({
      ...changes,
      ...(archived === undefined ? {} : { archivedAt: archived ? sql`now()` : null }),
      updatedAt: sql`now()`,
    })
    .where(owned(me, id))
    .returning()
  if (!row) throw noSession()
  return toSession(row)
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
    // The lock makes appends to one session happen one after the other, so each gets its own positions.
    const [session] = await tx
      .select({ id: chatSessions.id })
      .from(chatSessions)
      .where(owned(me, sessionId))
      .for('update')
    if (!session) throw noSession()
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
