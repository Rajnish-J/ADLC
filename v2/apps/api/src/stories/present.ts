// Turns story rows into what the API answers with.
import { storyKey, type Story, type StoryExternalLink, type User } from '@adlc/contracts'
import { and, asc, inArray, isNull } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { stories, storyExternalLinks, users } from '../db/schema.js'

export type StoryRow = typeof stories.$inferSelect

/** The users with these ids whose accounts still exist, by id. */
export async function usersById(db: Pick<Db, 'select'>, ids: (string | null)[]): Promise<Map<string, User>> {
  const wanted = [...new Set(ids.filter((id) => id !== null))]
  if (wanted.length === 0) return new Map()
  const rows = await db
    .select()
    .from(users)
    .where(and(inArray(users.id, wanted), isNull(users.deletedAt)))
  return new Map(
    rows.map(({ id, email, displayName, avatarUrl, orgRole }) => [id, { id, email, displayName, avatarUrl, orgRole }]),
  )
}

export async function toStories(
  db: Pick<Db, 'select'>,
  rows: { story: StoryRow; projectKey: string }[],
): Promise<Story[]> {
  const people = await usersById(
    db,
    rows.flatMap(({ story }) => [story.assigneeId, story.createdById]),
  )
  const person = (id: string | null) => (id ? (people.get(id) ?? null) : null)
  return rows.map(({ story, projectKey }) => ({
    id: story.id,
    projectId: story.projectId,
    key: storyKey(projectKey, story.number),
    number: story.number,
    title: story.title,
    description: story.description,
    status: story.status,
    priority: story.priority,
    assignee: person(story.assigneeId),
    labels: story.labels,
    acceptanceCriteria: story.acceptanceCriteria,
    isBlocked: story.isBlocked,
    blockedReason: story.blockedReason,
    dueDate: story.dueDate,
    rank: story.rank,
    version: story.version,
    createdBy: person(story.createdById),
    createdAt: story.createdAt.toISOString(),
    updatedAt: story.updatedAt.toISOString(),
  }))
}

/** The issues linked to these stories, oldest first. */
export async function linksOf(db: Pick<Db, 'select'>, storyIds: string[]): Promise<StoryExternalLink[]> {
  if (storyIds.length === 0) return []
  const rows = await db
    .select()
    .from(storyExternalLinks)
    .where(inArray(storyExternalLinks.storyId, storyIds))
    .orderBy(asc(storyExternalLinks.createdAt), asc(storyExternalLinks.issueId))
  return rows.map(toLink)
}

export const toLink = (row: typeof storyExternalLinks.$inferSelect): StoryExternalLink => ({
  storyId: row.storyId,
  provider: row.provider,
  issueId: row.issueId,
  url: row.url,
  title: row.title,
  state: row.state,
  syncedAt: row.syncedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
})
