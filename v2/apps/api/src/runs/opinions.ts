// What people think of a run. It is about the agent, so nobody is named.
import type { RunOpinions } from '@adlc/contracts'
import { desc, eq } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { runFeedback } from '../db/schema.js'

export async function opinionsOn(db: Pick<Db, 'select'>, runId: string, userId: string): Promise<RunOpinions> {
  const all = await db
    .select()
    .from(runFeedback)
    .where(eq(runFeedback.runId, runId))
    .orderBy(desc(runFeedback.updatedAt), desc(runFeedback.userId))
  const mine = all.find((feedback) => feedback.userId === userId)
  const count = (wanted: number) => all.filter(({ rating }) => rating === wanted).length
  return {
    up: count(1),
    down: count(-1),
    comments: all.flatMap(({ rating, comment, userId: by }) => (comment && by !== userId ? [{ rating, comment }] : [])),
    mine: mine ? { rating: mine.rating, comment: mine.comment } : null,
  }
}
