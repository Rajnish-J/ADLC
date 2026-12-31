// Rows of the catalog tables, in the shapes of the contracts. Columns are named one by one, so that internal ones such
// as the content hash never leave.
import type { AgentDetail, Skill, WorkflowDetail } from '@adlc/contracts'
import type { agents, skills, workflows } from '../db/schema.js'

export const toSkill = (row: typeof skills.$inferSelect): Skill => ({
  id: row.id,
  slug: row.slug,
  source: row.source,
  projectId: row.projectId,
  branch: row.branch,
  sourcePath: row.sourcePath,
  name: row.name,
  description: row.description,
  instructions: row.instructions,
  minProjectRole: row.minProjectRole,
  issues: row.issues,
  createdAt: row.createdAt.toISOString(),
})

export const toAgent = (row: typeof agents.$inferSelect, enabled: boolean): AgentDetail => ({
  ...toSkill(row),
  stage: row.stage,
  executionTarget: row.executionTarget,
  tools: row.tools,
  model: row.model,
  enabled,
})

export const toWorkflow = (row: typeof workflows.$inferSelect): WorkflowDetail => ({
  id: row.id,
  projectId: row.projectId,
  source: row.projectId ? 'platform' : 'builtin',
  name: row.name,
  description: row.description,
  isDefault: row.isDefault,
  spec: row.spec,
  version: row.version,
  createdAt: row.createdAt.toISOString(),
})
