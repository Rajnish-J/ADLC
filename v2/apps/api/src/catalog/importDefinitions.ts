// Turns parsed definitions into entries of the catalog and hands them to the orchestrator, which owns it. For what
// GitHub has (repos/catalogImport.ts) and for what VS Code sends (sync.ts). The caller checks the permission.
import { createHash } from 'node:crypto'
import { CatalogSyncResultSchema, type CatalogSyncResult } from '@adlc/contracts'
import { kindOf, slug, type Definition } from '@adlc/core/discovery'
import { badAnswer, type OrchestratorClient } from '../orchestrator/client.js'

/** The limits of POST /catalog/import (services/orchestrator/app/catalog/models.py). */
const MAX_ENTRIES = 500
const MAX_SLUG = 100

const cut = (text: string, length: number) => text.trim().slice(0, length)

function entry(definition: Definition) {
  const fromFile = definition.sourcePath.split('/').at(-1)!
  const id = cut(slug(definition.name) || slug(fromFile) || 'agent', MAX_SLUG).replace(/-+$/, '')
  return {
    slug: id,
    name: cut(definition.name, 100) || id,
    description: cut(definition.description, 2_000),
    instructions: definition.instructions,
    sourcePath: definition.sourcePath,
    contentHash: createHash('sha256').update(definition.raw).digest('hex'),
    issues: definition.issues.map((issue) => cut(issue, 500)).slice(0, 20),
  }
}

const agentEntry = (definition: Definition) => ({
  ...entry(definition),
  stage: cut(definition.stage ?? '', 50) || 'any',
  tools: definition.tools
    .map((tool) => cut(tool, 100))
    .filter(Boolean)
    .slice(0, 100),
  model: cut(definition.model ?? '', 120) || null,
})

/** Makes these the repository entries of the project. With `branch` null there are none, and they are removed. */
export async function importDefinitions(
  orchestrator: OrchestratorClient,
  projectId: string,
  branch: string | null,
  definitions: readonly Definition[],
): Promise<CatalogSyncResult> {
  const of = (kind: 'agent' | 'skill') =>
    definitions.filter(({ sourceKind }) => kindOf(sourceKind) === kind).slice(0, MAX_ENTRIES)
  const answer = await orchestrator.importCatalog({
    projectId,
    branch,
    agents: of('agent').map(agentEntry),
    skills: of('skill').map(entry),
  })
  const result = CatalogSyncResultSchema.safeParse(answer)
  if (!result.success) throw badAnswer('catalog')
  return result.data
}

export const hasChanges = ({ added, updated, removed }: CatalogSyncResult) => added + updated + removed > 0
