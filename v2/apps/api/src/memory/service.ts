// Reads the memory of a project for a person. Writing it comes with the memory endpoints (#22).
import type { Me, MemoryItem, MemoryKind, MemorySearch, MemorySearchInput, MemoryStatus } from '@adlc/contracts'
import { and, desc, eq, inArray } from 'drizzle-orm'
import type { AiClient } from '../ai/client.js'
import { loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { memoryItems } from '../db/schema.js'
import { SEARCHABLE_STATUSES } from './embedding.js'
import { toMemoryItem } from './present.js'
import { searchMemory, type MemorySearchOptions } from './search.js'

const MAX_LISTED_ITEMS = 50

export interface MemoryFilter {
  kind?: MemoryKind | undefined
  /** Accepted and proposed items when left out. */
  status?: MemoryStatus | undefined
}

/** The newest items first, pinned ones before the others. */
export async function listProjectMemory(db: Db, me: Me, key: string, filter: MemoryFilter = {}): Promise<MemoryItem[]> {
  const { project } = await loadProjectAccess(db, me, key)
  const rows = await db
    .select()
    .from(memoryItems)
    .where(
      and(
        eq(memoryItems.projectId, project.id),
        filter.status ? eq(memoryItems.status, filter.status) : inArray(memoryItems.status, [...SEARCHABLE_STATUSES]),
        filter.kind ? eq(memoryItems.kind, filter.kind) : undefined,
      ),
    )
    .orderBy(desc(memoryItems.pinned), desc(memoryItems.updatedAt), desc(memoryItems.id))
    .limit(MAX_LISTED_ITEMS)
  return rows.map(toMemoryItem)
}

export async function searchProjectMemory(
  db: Db,
  ai: AiClient | null,
  me: Me,
  key: string,
  input: MemorySearchInput,
  options?: MemorySearchOptions,
): Promise<MemorySearch> {
  const { project } = await loadProjectAccess(db, me, key)
  return searchMemory(db, ai, project.id, input, options)
}
