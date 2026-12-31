import type { MemoryItem } from '@adlc/contracts'
import type { memoryItems } from '../db/schema.js'

export const toMemoryItem = (row: typeof memoryItems.$inferSelect): MemoryItem => ({
  id: row.id,
  projectId: row.projectId,
  scope: row.scope,
  storyId: row.storyId,
  kind: row.kind,
  status: row.status,
  title: row.title,
  content: row.content,
  tags: row.tags,
  pinned: row.pinned,
  fileRefs: row.fileRefs,
  source: row.source,
  sourceRef: row.sourceRef,
  promotedFromId: row.promotedFromId,
  runId: row.runId,
  createdById: row.createdById,
  decidedById: row.decidedById,
  decidedAt: row.decidedAt?.toISOString() ?? null,
  decisionComment: row.decisionComment,
  embeddingModel: row.embeddingModel,
  embeddedAt: row.embeddedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
})
