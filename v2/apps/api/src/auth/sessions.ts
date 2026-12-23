// Server-side sessions (ADR 0006, Web sessions). The database's clock decides every expiry.
import { createHash, randomBytes } from 'node:crypto'
import { RECENT_SIGN_IN_SECONDS, SESSION_IDLE_SECONDS, SESSION_MAX_SECONDS } from '@adlc/contracts'
import { and, eq, gt, isNull, lt, sql, type SQL } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { auditLog, organizations, sessions, users } from '../db/schema.js'
import { revokeUserAccessTokens } from './tokens.js'

/** What the database stores for a session id, and what the `sid` claim carries. */
export const hashSessionId = (sessionId: string): string => createHash('sha256').update(sessionId).digest('hex')

/** min(now + idle limit, created_at + absolute limit) */
const expiry = (createdAt: SQL | typeof sessions.createdAt) =>
  sql`least(now() + make_interval(secs => ${SESSION_IDLE_SECONDS}), ${createdAt} + make_interval(secs => ${SESSION_MAX_SECONDS}))`

/** Not revoked and not expired. */
const isLive = () => and(isNull(sessions.revokedAt), gt(sessions.expiresAt, sql`now()`))

async function insertSession(db: Pick<Db, 'insert'>, userId: string, createdAt?: Date): Promise<string> {
  const sessionId = randomBytes(32).toString('base64url')
  const start = createdAt ? sql`${createdAt.toISOString()}::timestamptz` : sql`now()`
  await db.insert(sessions).values({ id: hashSessionId(sessionId), userId, createdAt: start, expiresAt: expiry(start) })
  return sessionId
}

/** A new session for a user who has just signed in. The browser's previous one, if any, ends here. */
export function createSession(db: Db, userId: string, previousSid?: string): Promise<string> {
  return db.transaction(async (tx) => {
    if (previousSid) await revokeSession(tx, previousSid)
    return insertSession(tx, userId)
  })
}

/**
 * A new id for a live session, for when the user's privileges change. The sign-in time stays, so rotating does not
 * extend the absolute limit. Null when the session is no longer live.
 */
export function rotateSession(db: Db, sid: string): Promise<string | null> {
  return db.transaction(async (tx) => {
    const [old] = await tx
      .update(sessions)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(sessions.id, sid), isLive()))
      .returning()
    return old ? insertSession(tx, old.userId, old.createdAt) : null
  })
}

/** A revoked session keeps the time it was first revoked, and is never revived. */
export async function revokeSession(db: Pick<Db, 'update'>, sid: string): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(sessions.id, sid), isNull(sessions.revokedAt)))
}

/** For when an admin changes a user's role. */
export async function revokeUserSessions(db: Pick<Db, 'update'>, userId: string): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
}

/**
 * Ends every session of the person behind a live session, and their personal access tokens too when asked. False when
 * the session is not live, and then nothing changes.
 */
export function signOutEverywhere(db: Db, sid: string, revokeTokens: boolean): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [user] = await tx
      .select({ id: users.id, orgId: users.orgId })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.id, sid), isLive(), isNull(users.deletedAt)))
    if (!user) return false
    await revokeUserSessions(tx, user.id)
    const tokensRevoked = revokeTokens ? await revokeUserAccessTokens(tx, user.id) : 0
    await tx.insert(auditLog).values({
      orgId: user.orgId,
      actorId: user.id,
      action: 'user.signed_out_everywhere',
      targetType: 'user',
      targetId: user.id,
      after: { tokensRevoked, authMethod: 'session' },
      client: 'web',
    })
    return true
  })
}

/**
 * The user of a live session, their organization and whether the sign-in is recent, or null. Using a session slides
 * its expiry.
 */
export async function useSession(db: Db, sid: string, userId: string) {
  const [found] = await db
    .select({
      user: users,
      organization: organizations,
      // Rotation keeps the sign-in time, so it never makes an old sign-in recent.
      recentSignIn: sql<boolean>`${sessions.createdAt} > now() - make_interval(secs => ${RECENT_SIGN_IN_SECONDS})`,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(organizations, eq(organizations.id, users.orgId))
    .where(and(eq(sessions.id, sid), eq(sessions.userId, userId), isLive(), isNull(users.deletedAt)))
  if (!found) return null
  // Written at most once a minute.
  await db
    .update(sessions)
    .set({ lastSeenAt: sql`now()`, expiresAt: expiry(sessions.createdAt) })
    .where(and(eq(sessions.id, sid), isLive(), lt(sessions.lastSeenAt, sql`now() - interval '1 minute'`)))
  return found
}
