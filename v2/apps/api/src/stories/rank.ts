// Board order. All stories of a project share one rank sequence, and a column lists its stories by rank, then number.
// A drop between two cards takes the midpoint of their ranks. When a gap gets too small, the project's ranks are spread
// out again. Call these only while the project is locked, so that two drops never pick the same midpoint.
import type { StoryStatus } from '@adlc/contracts'
import { and, asc, eq, max, ne, sql } from 'drizzle-orm'
import { stories } from '../db/schema.js'
import type { Transaction } from '../projects/service.js'

export const RANK_STEP = 1024
const MIN_GAP = 1e-6

/** The cards a story was dropped between, as the caller saw the column. */
export interface Placement {
  afterId?: string | undefined
  beforeId?: string | undefined
}

/** A new story goes after every other story of the project: at the bottom of whichever column it starts in. */
export async function bottomRank(tx: Transaction, projectId: string): Promise<number> {
  const [row] = await tx
    .select({ highest: max(stories.rank) })
    .from(stories)
    .where(eq(stories.projectId, projectId))
  return (row?.highest ?? 0) + RANK_STEP
}

async function spreadRanks(tx: Transaction, projectId: string): Promise<void> {
  await tx.execute(sql`
    update "stories" as s set "rank" = r.position * ${sql.raw(String(RANK_STEP))}
    from (select "id", row_number() over (order by "rank", "number") as position from "stories"
          where "project_id" = ${projectId}) as r
    where s."id" = r."id"`)
}

/**
 * The rank for a story dropped into a column: right after `afterId`, or else right before `beforeId`. Null when neither
 * is in that column, because the board changed since the caller loaded it.
 */
export async function placeRank(
  tx: Transaction,
  projectId: string,
  status: StoryStatus,
  storyId: string,
  { afterId, beforeId }: Placement,
): Promise<number | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const column = await tx
      .select({ id: stories.id, rank: stories.rank })
      .from(stories)
      .where(and(eq(stories.projectId, projectId), eq(stories.status, status), ne(stories.id, storyId)))
      .orderBy(asc(stories.rank), asc(stories.number))
    const after = column.findIndex((story) => story.id === afterId)
    const index = after >= 0 ? after + 1 : column.findIndex((story) => story.id === beforeId)
    if (index < 0) return null

    const previous = column[index - 1]?.rank
    const next = column[index]?.rank
    if (previous === undefined) return next === undefined ? RANK_STEP : next - RANK_STEP
    if (next === undefined) return previous + RANK_STEP
    if (next - previous > MIN_GAP) return (previous + next) / 2
    await spreadRanks(tx, projectId)
  }
  return null
}
