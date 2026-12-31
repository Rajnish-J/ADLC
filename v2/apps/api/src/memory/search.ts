// Memory search. Keyword search always runs. With an embedding model, a search by meaning runs too and the two rankings
// are merged, so an item that is not embedded yet can still be found by its words.
import { MemorySearchInputSchema, type MemoryMatch, type MemorySearch, type MemorySearchInput } from '@adlc/contracts'
import { and, asc, cosineDistance, desc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { AiError, type AiClient } from '../ai/client.js'
import type { Db } from '../db/client.js'
import { memoryItems } from '../db/schema.js'
import { parse } from '../errors.js'
import { MAX_EMBEDDED_CHARS, SEARCHABLE_STATUSES } from './embedding.js'
import { toMemoryItem } from './present.js'

/** How many items each of the two searches puts forward. */
const CANDIDATES = 50
/** Less alike than this is not related. Unrelated texts score about 0.1 to 0.2. */
const MIN_SIMILARITY = 0.3
/** A search does not wait long for the provider: it can still answer by keyword. */
const EMBED_TIMEOUT_MS = 5_000
/** Reciprocal-rank fusion: the usual constant, which keeps the first few places of one list from deciding all. */
const RANK_OFFSET = 60

export interface MemorySearchOptions {
  embedTimeoutMs?: number
  /** Also finds items with only some of the words. For a whole task, which no item repeats word by word. */
  anyWord?: boolean
  /** Called when the provider could not be used and the search fell back to keywords, for the log. */
  onFallback?: (error: unknown) => void
}

type Row = typeof memoryItems.$inferSelect

/**
 * Searches the memory of one project. It does not check permissions: the caller has already checked that the person may
 * see the project.
 */
export async function searchMemory(
  db: Db,
  ai: AiClient | null,
  projectId: string,
  input: MemorySearchInput,
  options: MemorySearchOptions = {},
): Promise<MemorySearch> {
  const query = parse(MemorySearchInputSchema, input)
  const filters = [
    eq(memoryItems.projectId, projectId),
    query.status ? eq(memoryItems.status, query.status) : inArray(memoryItems.status, [...SEARCHABLE_STATUSES]),
    query.scope ? eq(memoryItems.scope, query.scope) : undefined,
    query.storyId ? eq(memoryItems.storyId, query.storyId) : undefined,
    query.kind ? eq(memoryItems.kind, query.kind) : undefined,
  ]

  const [byWords, byMeaning] = await Promise.all([
    keywordSearch(db, query.q, filters, options.anyWord),
    semanticSearch(db, ai, query.q, filters, options),
  ])

  const lists = byMeaning ? 2 : 1
  const best = lists / (RANK_OFFSET + 1)
  const found = new Map<string, { row: Row; sum: number; match: MemoryMatch }>()
  const add = (rows: Row[], match: MemoryMatch) =>
    rows.forEach((row, position) => {
      const share = 1 / (RANK_OFFSET + position + 1)
      const other = found.get(row.id)
      if (other) {
        other.sum += share
        other.match = 'both'
      } else found.set(row.id, { row, sum: share, match })
    })
  add(byWords, 'keyword')
  add(byMeaning ?? [], 'semantic')

  return {
    mode: byMeaning ? 'hybrid' : 'keyword',
    results: [...found.values()]
      .sort((a, b) => b.sum - a.sum)
      .slice(0, query.limit)
      .map(({ row, sum, match }) => ({ item: toMemoryItem(row), score: Math.min(sum / best, 1), match })),
  }
}

/** The items that were learned from failures with a like meaning. Null when there is no search by meaning. */
export function searchLearned(
  db: Db,
  ai: AiClient | null,
  projectId: string,
  q: string,
  options: MemorySearchOptions = {},
): Promise<Row[] | null> {
  const filters = [
    eq(memoryItems.projectId, projectId),
    eq(memoryItems.source, 'debug'),
    inArray(memoryItems.status, [...SEARCHABLE_STATUSES]),
  ]
  return semanticSearch(db, ai, q, filters, options)
}

function keywordSearch(db: Db, q: string, filters: (SQL | undefined)[], anyWord = false): Promise<Row[]> {
  // Between two words there are spaces around the sign. In a word, such as a part of an address, there are none.
  const terms = anyWord
    ? sql`replace(plainto_tsquery('english', ${q})::text, ' & ', ' | ')::tsquery`
    : sql`websearch_to_tsquery('english', ${q})`
  return db
    .select()
    .from(memoryItems)
    .where(and(...filters, sql`${memoryItems.search} @@ ${terms}`))
    .orderBy(desc(sql`ts_rank(${memoryItems.search}, ${terms})`), desc(memoryItems.updatedAt), asc(memoryItems.id))
    .limit(CANDIDATES)
}

/** Null when there is no search by meaning: no embedding model, or the provider could not be used. */
async function semanticSearch(
  db: Db,
  ai: AiClient | null,
  q: string,
  filters: (SQL | undefined)[],
  { embedTimeoutMs = EMBED_TIMEOUT_MS, onFallback }: MemorySearchOptions,
): Promise<Row[] | null> {
  if (!ai?.embeddingsAvailable) return null
  const signal = AbortSignal.timeout(embedTimeoutMs)
  let vector: number[]
  try {
    vector = (await ai.embed([q.slice(0, MAX_EMBEDDED_CHARS)], { signal }))[0]!
  } catch (error) {
    if (!(error instanceof AiError) && !signal.aborted) throw error
    onFallback?.(error)
    return null
  }

  const distance = cosineDistance(memoryItems.embedding, vector)
  const rows = await db.transaction(async (tx) => {
    // The index is shared by all projects. Without this, filtering its first matches can leave too few.
    await tx.execute(sql`set local hnsw.iterative_scan = strict_order`)
    return (
      tx
        .select({ item: memoryItems, distance: sql<number>`${distance}` })
        .from(memoryItems)
        // Vectors of another model cannot be compared with this one.
        .where(and(...filters, eq(memoryItems.embeddingModel, ai.embeddingModel!)))
        .orderBy(distance)
        .limit(CANDIDATES)
    )
  })
  return rows.filter((row) => 1 - Number(row.distance) >= MIN_SIMILARITY).map((row) => row.item)
}
