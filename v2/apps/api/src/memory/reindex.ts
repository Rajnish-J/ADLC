// Embeds the memory items that have no vector, or one that is out of date.
import { and, asc, eq, gt, inArray } from 'drizzle-orm'
import type { AiClient } from '../ai/client.js'
import type { Db } from '../db/client.js'
import { memoryItems } from '../db/schema.js'
import { embeddingHash, embeddingText, SEARCHABLE_STATUSES } from './embedding.js'

const BATCH = 64

export interface ReindexOptions {
  /** Embed every item again, also those that are up to date. */
  force?: boolean
  batchSize?: number
}

export interface ReindexResult {
  embedded: number
  /** Items that were up to date. */
  skipped: number
}

/**
 * Goes through the accepted and proposed items of every project, a batch at a time. Each batch is saved as soon as it
 * is embedded, so when the provider fails, running it again carries on where it stopped. It leaves `updatedAt` alone:
 * the item did not change.
 */
export async function reindexMemory(
  db: Db,
  ai: AiClient,
  { force = false, batchSize = BATCH }: ReindexOptions = {},
): Promise<ReindexResult> {
  const model = ai.embeddingModel!
  const result: ReindexResult = { embedded: 0, skipped: 0 }
  let after: string | undefined
  for (;;) {
    const items = await db
      .select({
        id: memoryItems.id,
        title: memoryItems.title,
        content: memoryItems.content,
        hash: memoryItems.embeddingHash,
      })
      .from(memoryItems)
      .where(and(inArray(memoryItems.status, [...SEARCHABLE_STATUSES]), after ? gt(memoryItems.id, after) : undefined))
      .orderBy(asc(memoryItems.id))
      .limit(batchSize)
    if (items.length === 0) return result
    after = items.at(-1)!.id

    const stale = items
      .map((item) => ({ ...item, current: embeddingHash(model, item.title, item.content) }))
      .filter((item) => force || item.hash !== item.current)
    result.skipped += items.length - stale.length
    if (stale.length === 0) continue

    const vectors = await ai.embed(stale.map((item) => embeddingText(item.title, item.content)))
    await db.transaction(async (tx) => {
      for (const [i, item] of stale.entries()) {
        await tx
          .update(memoryItems)
          .set({ embedding: vectors[i]!, embeddingModel: model, embeddingHash: item.current, embeddedAt: new Date() })
          .where(eq(memoryItems.id, item.id))
      }
    })
    result.embedded += stale.length
  }
}
