// The computers of a person. Nobody else sees them, project leads and administrators included, so everything about a
// computer is looked up through its person.
import { COMPUTER_OFFLINE_SECONDS, type Computer, type ThisComputer } from '@adlc/contracts'
import { lt, ne, or, sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { computers } from '../db/schema.js'
import type { Transaction } from '../projects/service.js'

type ComputerRow = typeof computers.$inferSelect

/** Every open window says every few seconds that it is there. That is written down only this often. */
const SEEN_EVERY_SECONDS = 30

export const presentComputer = ({ id, name, platform, lastSeenAt }: ComputerRow, now = Date.now()): Computer => ({
  id,
  name,
  platform,
  isOnline: now - lastSeenAt.getTime() < COMPUTER_OFFLINE_SECONDS * 1000,
  lastSeenAt: lastSeenAt.toISOString(),
})

/** The id of a computer of the person, which is there now. */
export async function seenComputer(tx: Transaction, userId: string, { key, name, platform }: ThisComputer) {
  const [row] = await tx
    .insert(computers)
    .values({ userId, key, name, platform })
    .onConflictDoUpdate({
      target: [computers.userId, computers.key],
      set: { name, platform, lastSeenAt: sql`now()` },
    })
    .returning({ id: computers.id })
  return row!.id
}

/** The same, for the word that an open window gives again and again. */
export async function touchComputer(db: Db, userId: string, { key, name, platform }: ThisComputer): Promise<void> {
  await db
    .insert(computers)
    .values({ userId, key, name, platform })
    .onConflictDoUpdate({
      target: [computers.userId, computers.key],
      set: { name, platform, lastSeenAt: sql`now()` },
      setWhere: or(
        lt(computers.lastSeenAt, sql`now() - make_interval(secs => ${SEEN_EVERY_SECONDS})`),
        ne(computers.name, name),
        ne(computers.platform, platform),
      )!,
    })
}
