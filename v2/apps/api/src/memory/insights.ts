// Where memory comes from and what of it is used, and what an assistant is told. It shows the items of the project, and
// of the personal ones only those of the person who asks.
import {
  GIVEN_LEVELS,
  MEMORY_INSIGHTS_PAGE,
  OLD_MEMORY_DAYS,
  type Me,
  type MemoryInsight,
  type MemoryInsights,
  type MemoryOrigin,
  type MemoryPreview,
  type MemoryShown,
  type MemoryUse,
} from '@adlc/contracts'
import { aliasedTable, and, desc, eq, inArray, sql } from 'drizzle-orm'
import { loadProjectAccess } from '../auth/access.js'
import { memoryOf } from '../chat/engine.js'
import { rememberedText } from '../chat/prompt.js'
import { getSession, listProjectChats } from '../chat/store.js'
import type { Db } from '../db/client.js'
import { debugSessions, memoryItems, runs, stories, users } from '../db/schema.js'
import { notFound } from '../errors.js'
import { chooseMemory, GIVEN_CHARS, pinnedMemoryOf } from './given.js'
import { listPersonalMemory } from './personal.js'

const DAY_MS = 86_400_000
const isOld = (updatedAt: string) => Date.now() - Date.parse(updatedAt) > OLD_MEMORY_DAYS * DAY_MS

/** How many runs got each item, from the context packages of their steps. Trying one out does not count. */
async function runsByItem(db: Db, projectId: string): Promise<Map<string, number>> {
  const { rows } = await db.execute<{ id: string; runs: number }>(sql`
    select piece ->> 'memoryId' as id, count(distinct package.run_id)::int as runs
    from context_packages package, jsonb_array_elements(package.pieces) piece
    where package.project_id = ${projectId} and package.run_id is not null and piece ->> 'type' = 'memory'
    group by 1`)
  return new Map(rows.map(({ id, runs }) => [id, runs]))
}

/** The items of the project, without their texts: there can be many. */
async function projectItems(db: Db, projectId: string, projectKey: string): Promise<MemoryInsight[]> {
  const author = aliasedTable(users, 'author')
  const [rows, used, pinned] = await Promise.all([
    db
      .select({
        id: memoryItems.id,
        scope: memoryItems.scope,
        title: memoryItems.title,
        kind: memoryItems.kind,
        status: memoryItems.status,
        source: memoryItems.source,
        pinned: memoryItems.pinned,
        updatedAt: memoryItems.updatedAt,
        author: author.displayName,
        runId: runs.id,
        runName: runs.workflowName,
        storyNumber: stories.number,
        storyTitle: stories.title,
      })
      .from(memoryItems)
      .leftJoin(author, eq(author.id, memoryItems.createdById))
      .leftJoin(runs, and(eq(runs.id, memoryItems.runId), eq(runs.projectId, projectId)))
      .leftJoin(stories, and(eq(stories.id, memoryItems.storyId), eq(stories.projectId, projectId)))
      .where(eq(memoryItems.projectId, projectId)),
    runsByItem(db, projectId),
    pinnedMemoryOf(db, projectId),
  ])
  const debugged = rows.flatMap(({ source, runId }) => (source === 'debug' && runId ? [runId] : []))
  const sessions = debugged.length
    ? await db
        .selectDistinctOn([debugSessions.runId], { id: debugSessions.id, runId: debugSessions.runId })
        .from(debugSessions)
        .where(and(inArray(debugSessions.runId, debugged), eq(debugSessions.status, 'resolved')))
        .orderBy(debugSessions.runId, desc(debugSessions.updatedAt))
    : []
  const fits = new Set(chooseMemory({ project: pinned, own: [], ratings: [] }).given.map(({ id }) => id))
  const isPinned = new Set(pinned.map(({ id }) => id))

  return rows.map((row) => {
    const { id, scope, source, status, runId } = row
    const runCount = used.get(id) ?? 0
    const use = (): MemoryUse => {
      if (status === 'rejected' || status === 'archived') return 'off'
      if (isPinned.has(id)) return fits.has(id) ? 'always' : 'no_room'
      return runCount > 0 ? 'runs' : 'never'
    }
    const origins: MemoryOrigin[] = []
    if (source === 'debug') {
      const session = sessions.find((one) => one.runId === runId)
      origins.push({ type: 'debug', name: session ? 'a solved failure' : null, ref: session?.id ?? null })
    }
    if (runId || source === 'run') origins.push({ type: 'run', name: row.runName, ref: runId })
    if (row.storyNumber !== null || scope === 'story' || source === 'story_done') {
      const name = row.storyNumber === null ? null : `${projectKey}-${row.storyNumber} ${row.storyTitle}`
      origins.push({ type: 'story', name, ref: row.storyNumber === null ? null : String(row.storyNumber) })
    }
    // The platform writes items too, and those have no person.
    if (row.author || source === 'manual') origins.push({ type: 'person', name: row.author, ref: null })
    const updatedAt = row.updatedAt.toISOString()
    return {
      ...{ id, level: scope, text: row.title, kind: row.kind, status, source, pinned: row.pinned, use: use() },
      ...{ runs: runCount, isOld: isOld(updatedAt), origins, updatedAt },
    }
  })
}

/** What is remembered for the person in all chats, and in those about this project. */
async function ownItems(db: Db, me: Me, chats: ReadonlySet<string>): Promise<MemoryInsight[]> {
  const own = (await listPersonalMemory(db, me)).filter(
    ({ level, chat }) => level === 'personal' || (chat !== null && chats.has(chat.id)),
  )
  // Each chat has its own room.
  const places = new Map<string, typeof own>()
  for (const item of own) {
    const place = item.level === 'personal' ? '' : item.chat!.id
    places.set(place, [...(places.get(place) ?? []), item])
  }
  const fits = new Set(
    [...places.values()].flatMap((items) =>
      chooseMemory({ project: [], own: items, ratings: [] }).given.map(({ id }) => id),
    ),
  )
  return own.map(({ id, level, text, pinned, source, chat, updatedAt }) => ({
    ...{ id, level, text, kind: null, status: null, source, pinned, use: fits.has(id) ? 'always' : 'no_room' },
    ...{ runs: 0, isOld: isOld(updatedAt), updatedAt },
    origins: [
      ...(source === 'chat' ? [{ type: 'chat' as const, name: chat?.title ?? null, ref: chat?.id ?? null }] : []),
      ...(source === 'manual' ? [{ type: 'person' as const, name: me.user.displayName, ref: null }] : []),
    ],
  }))
}

const SHOWN: Record<MemoryShown, (item: MemoryInsight) => boolean> = {
  all: () => true,
  unused: ({ use }) => use === 'never' || use === 'no_room',
  old: ({ isOld, use }) => isOld && use !== 'off',
}

/** The most first. */
function countsOf(values: readonly (string | null)[]): { value: string; count: number }[] {
  const counted = new Map<string, number>()
  for (const value of values) if (value !== null) counted.set(value, (counted.get(value) ?? 0) + 1)
  return [...counted].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count)
}

export async function memoryInsights(
  db: Db,
  me: Me,
  key: string,
  { show, page }: { show: MemoryShown; page: number },
): Promise<MemoryInsights> {
  const { project } = await loadProjectAccess(db, me, key)
  const chats = await listProjectChats(db, me, project.id)
  const [ofProject, own] = await Promise.all([
    projectItems(db, project.id, project.key),
    ownItems(db, me, new Set(chats.map(({ id }) => id))),
  ])
  const all = [...ofProject, ...own].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || (a.id < b.id ? -1 : 1))
  const wanted = all.filter(SHOWN[show])
  if (show === 'old') wanted.reverse()
  const start = (page - 1) * MEMORY_INSIGHTS_PAGE
  return {
    counts: {
      level: countsOf(all.map(({ level }) => level)),
      kind: countsOf(all.map(({ kind }) => kind)),
      status: countsOf(all.map(({ status }) => status)),
      source: countsOf(all.map(({ source }) => source)),
    },
    shown: { all: all.length, unused: all.filter(SHOWN.unused).length, old: all.filter(SHOWN.old).length },
    items: wanted.slice(start, start + MEMORY_INSIGHTS_PAGE),
    chats: chats.filter(({ isArchived }) => !isArchived).map(({ id, title, assistant }) => ({ id, title, assistant })),
  }
}

/** What an assistant would be told now in a chat of the person, or in a new one. The chat itself uses the same code. */
export async function previewMemory(db: Db, me: Me, key: string, chat: string | undefined): Promise<MemoryPreview> {
  const access = await loadProjectAccess(db, me, key)
  if (chat && (await getSession(db, me, chat)).projectId !== access.project.id) {
    throw notFound('There is no such chat about this project.')
  }
  const memory = await memoryOf(db, me, chat ?? null, access.project.id)
  return {
    text: rememberedText(memory, me, access),
    levels: GIVEN_LEVELS.map((level) => ({
      level,
      used: memory.given.reduce((sum, item) => sum + (item.level === level ? item.text.length : 0), 0),
      max: GIVEN_CHARS[level],
    })),
    leftOut: memory.leftOut.map(({ level, id, text }) => ({ level, id, text })),
  }
}
