// What assistants remember for one person: for all their chats, or for one chat. Every query is limited to the caller,
// so an item of someone else is not found, the same as one that does not exist.
import {
  MAX_PERSONAL_MEMORIES,
  type Me,
  type PersonalMemory,
  type PersonalMemoryLevel,
  type UpdatePersonalMemoryInput,
} from '@adlc/contracts'
import { isPlainText, redactSecrets } from '@adlc/core'
import { and, count, desc, eq, isNull, or, sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { chatSessions, personalMemories } from '../db/schema.js'
import { HttpError, notFound } from '../errors.js'

const own = (me: Me) => and(eq(personalMemories.userId, me.user.id), eq(personalMemories.orgId, me.organization.id))
const noItem = () => notFound('There is no such memory item.')

const atLevel = (level: PersonalMemoryLevel, sessionId: string | null) =>
  level === 'personal' ? isNull(personalMemories.sessionId) : eq(personalMemories.sessionId, sessionId!)

interface PersonalFilter {
  /** Only the items that were remembered in this chat, of both levels. */
  learnedIn?: string
  /** Only the items that an assistant gets in this chat: the personal ones and those of the chat. Null for a new chat. */
  usedIn?: string | null
}

/** The pinned items, then the newest first. */
export async function listPersonalMemory(
  db: Db,
  me: Me,
  { learnedIn, usedIn }: PersonalFilter = {},
): Promise<PersonalMemory[]> {
  const rows = await db
    .select({ item: personalMemories, title: chatSessions.title })
    .from(personalMemories)
    // The title of a chat is private too. It is always one of the same person.
    .leftJoin(chatSessions, and(eq(chatSessions.id, personalMemories.learnedInId), eq(chatSessions.userId, me.user.id)))
    .where(
      and(
        own(me),
        learnedIn ? eq(personalMemories.learnedInId, learnedIn) : undefined,
        usedIn === undefined
          ? undefined
          : or(isNull(personalMemories.sessionId), usedIn ? eq(personalMemories.sessionId, usedIn) : undefined),
      ),
    )
    .orderBy(desc(personalMemories.pinned), desc(personalMemories.updatedAt), desc(personalMemories.id))
  return rows.map(({ item, title }) => ({
    id: item.id,
    level: item.sessionId ? 'conversation' : 'personal',
    text: item.text,
    pinned: item.pinned,
    source: item.source,
    chat: item.learnedInId && title !== null ? { id: item.learnedInId, title } : null,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  }))
}

async function getPersonalMemory(db: Db, me: Me, id: string): Promise<PersonalMemory> {
  const item = (await listPersonalMemory(db, me)).find((one) => one.id === id)
  if (!item) throw noItem()
  return item
}

/** A password or key does not belong in every later request to a model. */
function assertMayKeep(text: string): void {
  if (!isPlainText(text)) throw new HttpError(400, 'invalid_request', 'This holds characters that cannot be saved.')
  if (redactSecrets(text) !== text) {
    throw new HttpError(
      400,
      'secret_in_memory',
      'This looks like a password, token or key. Those are never remembered.',
    )
  }
}

interface NewPersonalMemory {
  level: PersonalMemoryLevel
  text: string
  pinned?: boolean
  /** The chat it comes from, which the caller must own. Left out when the person writes it on the page. */
  sessionId?: string
}

/** Saves an item. The same text at the same level is kept once: then `isNew` is false. */
export async function addPersonalMemory(
  db: Db,
  me: Me,
  { level, text, pinned = false, sessionId }: NewPersonalMemory,
): Promise<{ item: PersonalMemory; isNew: boolean }> {
  assertMayKeep(text)
  const sameLevel = and(own(me), atLevel(level, sessionId ?? null))
  const [known] = await db
    .select({ id: personalMemories.id })
    .from(personalMemories)
    .where(and(sameLevel, sql`lower(${personalMemories.text}) = lower(${text})`))
    .limit(1)
  if (known) return { item: await getPersonalMemory(db, me, known.id), isNew: false }
  const [total] = await db.select({ count: count() }).from(personalMemories).where(sameLevel)
  if (total!.count >= MAX_PERSONAL_MEMORIES) {
    throw new HttpError(409, 'memory_full', 'There is no room for more. Delete what is no longer needed first.')
  }
  const [row] = await db
    .insert(personalMemories)
    .values({
      orgId: me.organization.id,
      userId: me.user.id,
      sessionId: level === 'conversation' ? sessionId! : null,
      learnedInId: sessionId ?? null,
      source: sessionId ? 'chat' : 'manual',
      text,
      pinned,
    })
    .returning({ id: personalMemories.id })
  return { item: await getPersonalMemory(db, me, row!.id), isNew: true }
}

export async function updatePersonalMemory(
  db: Db,
  me: Me,
  id: string,
  { text, pinned }: UpdatePersonalMemoryInput,
): Promise<PersonalMemory> {
  if (text !== undefined) assertMayKeep(text)
  const [row] = await db
    .update(personalMemories)
    .set({
      ...(text === undefined ? {} : { text }),
      // Pinning does not make an item newer.
      updatedAt: text === undefined ? sql`${personalMemories.updatedAt}` : sql`clock_timestamp()`,
      ...(pinned === undefined ? {} : { pinned }),
    })
    .where(and(own(me), eq(personalMemories.id, id)))
    .returning({ id: personalMemories.id })
  if (!row) throw noItem()
  return getPersonalMemory(db, me, id)
}

export async function deletePersonalMemory(db: Db, me: Me, id: string): Promise<void> {
  const [row] = await db
    .delete(personalMemories)
    .where(and(own(me), eq(personalMemories.id, id)))
    .returning({ id: personalMemories.id })
  if (!row) throw noItem()
}
