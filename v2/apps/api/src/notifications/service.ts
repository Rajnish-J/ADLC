// Notifications about a person's own account (ADR 0006; #135). The change that causes one writes it in its own
// transaction, with `notify`, so that both are saved or neither. Each person reads and marks only their own.
import { NOTIFICATION_LIST_LIMIT, NotificationSchema, type Notification, type NotificationList } from '@adlc/contracts'
import { and, count, desc, eq, isNull, sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { notifications } from '../db/schema.js'

type NewNotification = {
  [K in Notification['kind']]: { kind: K; data: Extract<Notification, { kind: K }>['data'] }
}[Notification['kind']]

/** Adds one for `userId`. The data is checked here, so that nothing the contract does not name, such as a token, is kept. */
export async function notify(db: Pick<Db, 'insert'>, userId: string, { kind, data }: NewNotification): Promise<void> {
  const checked = NotificationSchema.parse({
    id: '00000000-0000-4000-8000-000000000000',
    createdAt: new Date().toISOString(),
    readAt: null,
    kind,
    data,
  })
  await db.insert(notifications).values({ userId, kind, data: checked.data })
}

const present = (row: typeof notifications.$inferSelect): Notification =>
  NotificationSchema.parse({
    ...row,
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
  })

/** The latest notifications of the caller, newest first, and how many they have not seen. */
export async function listNotifications(db: Db, userId: string): Promise<NotificationList> {
  const mine = eq(notifications.userId, userId)
  const [rows, [unread]] = await Promise.all([
    db
      .select()
      .from(notifications)
      .where(mine)
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(NOTIFICATION_LIST_LIMIT),
    db
      .select({ total: count() })
      .from(notifications)
      .where(and(mine, isNull(notifications.readAt))),
  ])
  return { notifications: rows.map(present), unread: unread!.total }
}

/**
 * Marks the caller's notifications as seen, up to and including `upTo`, in the order of the list. Seeing them changes no
 * platform data, so it is not audited. False when `upTo` is not one of theirs.
 */
export async function markNotificationsRead(db: Db, userId: string, upTo: string): Promise<boolean> {
  const mine = eq(notifications.userId, userId)
  const [found] = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(mine, eq(notifications.id, upTo)))
  if (!found) return false
  // Compared in the database, which keeps more of a time than JavaScript does: a Date would make the given one newer
  // than itself.
  const upToThis = sql`(${notifications.createdAt}, ${notifications.id}) <= (select created_at, id from notifications where id = ${upTo})`
  await db
    .update(notifications)
    .set({ readAt: sql`now()` })
    .where(and(mine, isNull(notifications.readAt), upToThis))
  return true
}
