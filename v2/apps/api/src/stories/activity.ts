// The activity of a story: what happened to it, for its team. Services add rows as they change things.
import type { Me, StoryActivityPage, StoryActivityQuery } from '@adlc/contracts'
import { and, desc, eq, inArray, lt } from 'drizzle-orm'
import { loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { storyActivity, users } from '../db/schema.js'
import { findStory } from './common.js'

export async function listActivity(
  db: Db,
  me: Me,
  key: string,
  number: string,
  { limit, before }: StoryActivityQuery,
): Promise<StoryActivityPage> {
  const access = await loadProjectAccess(db, me, key)
  const story = await findStory(db, access, number)
  const rows = await db
    .select()
    .from(storyActivity)
    .where(and(eq(storyActivity.storyId, story.id), before ? lt(storyActivity.id, before) : undefined))
    .orderBy(desc(storyActivity.id))
    // One more than asked for tells whether there is an older page.
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  const actorIds = [...new Set(page.map((row) => row.actorId).filter((id) => id !== null))]
  const actors =
    actorIds.length === 0
      ? []
      : await db.select({ id: users.id, displayName: users.displayName }).from(users).where(inArray(users.id, actorIds))
  return {
    entries: page.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
    actors,
    nextCursor: rows.length > limit ? page.at(-1)!.id : null,
  }
}
