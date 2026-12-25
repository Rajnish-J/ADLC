// Imports the agents and skills of a repository's default branch into the project's catalog. The files come from the
// platform's mirror, are only parsed, and the orchestrator writes the result (it owns the catalog).
import { createHash } from 'node:crypto'
import { RepoSyncStatsSchema, type AuditClient, type RepoSyncStats } from '@adlc/contracts'
import { discover, adapterFor, kindOf, slug, type Definition, type SourceFile } from '@adlc/core/discovery'
import { and, eq, inArray } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import type { Db } from '../db/client.js'
import { projectRepositories, projects, repoBlobs, repoBranches, repoFiles } from '../db/schema.js'
import type { OrchestratorClient } from '../orchestrator/client.js'

export type CatalogStats = NonNullable<RepoSyncStats['catalog']>

export interface CatalogImportDeps {
  db: Db
  /** Without it nothing is imported. */
  orchestrator?: OrchestratorClient | null | undefined
}

/** Who asked, for the audit log. */
export interface ImportRequest {
  requestedById: string | null
  client: AuditClient
}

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

/** The files of an indexed branch that an adapter reads. */
async function definitionFiles(db: Db, repositoryId: string, branchId: string): Promise<SourceFile[]> {
  const rows = await db
    .select({ path: repoFiles.path, blobSha: repoFiles.blobSha })
    .from(repoFiles)
    .where(and(eq(repoFiles.branchId, branchId), eq(repoFiles.status, 'stored')))
  const wanted = rows.filter(({ path }) => adapterFor(path) !== null)
  if (wanted.length === 0) return []
  const blobs = await db
    .select({ sha: repoBlobs.sha, content: repoBlobs.content })
    .from(repoBlobs)
    .where(
      and(
        eq(repoBlobs.repositoryId, repositoryId),
        inArray(repoBlobs.sha, [...new Set(wanted.map(({ blobSha }) => blobSha!))]),
      ),
    )
  const contents = new Map(blobs.map(({ sha, content }) => [sha, content]))
  return wanted.flatMap(({ path, blobSha }) => {
    const content = contents.get(blobSha!)
    return content === undefined ? [] : [{ path, content }]
  })
}

/** Sends what the default branch defines. With `branch` null, the repository entries of the project are removed. */
async function send(
  { db, orchestrator }: CatalogImportDeps & { orchestrator: OrchestratorClient },
  projectId: string,
  repositoryId: string,
  branch: string | null,
  definitions: Definition[],
  request: ImportRequest,
): Promise<CatalogStats> {
  const of = (kind: 'agent' | 'skill') =>
    definitions.filter(({ sourceKind }) => kindOf(sourceKind) === kind).slice(0, MAX_ENTRIES)
  const answer = await orchestrator.importCatalog({
    projectId,
    branch,
    agents: of('agent').map(agentEntry),
    skills: of('skill').map(entry),
  })
  const stats = RepoSyncStatsSchema.shape.catalog.unwrap().parse(answer)
  if (stats.added + stats.updated + stats.removed > 0) {
    const [project] = await db.select({ orgId: projects.orgId }).from(projects).where(eq(projects.id, projectId))
    if (project) {
      await recordAudit(db, {
        orgId: project.orgId,
        projectId,
        actorId: request.requestedById,
        client: request.client,
        action: 'repository.catalog_imported',
        targetType: 'repository',
        targetId: repositoryId,
        after: { branch, ...stats },
      })
    }
  }
  return stats
}

/**
 * Runs after a sync. Null when nothing was imported: the sync was for another branch, the default branch has no files
 * yet, or there is no orchestrator.
 */
export async function importRepositoryCatalog(
  deps: CatalogImportDeps,
  repositoryId: string,
  syncedBranch: string | null,
  request: ImportRequest,
): Promise<CatalogStats | null> {
  const { db, orchestrator } = deps
  if (!orchestrator) return null
  const [repository] = await db.select().from(projectRepositories).where(eq(projectRepositories.id, repositoryId))
  if (!repository || (syncedBranch !== null && syncedBranch !== repository.defaultBranch)) return null
  const [branch] = await db
    .select()
    .from(repoBranches)
    .where(and(eq(repoBranches.repositoryId, repositoryId), eq(repoBranches.isDefault, true)))
  if (branch && !branch.indexedSha) return null
  const definitions = branch ? discover(await definitionFiles(db, repositoryId, branch.id)) : []
  const { projectId } = repository
  return send({ db, orchestrator }, projectId, repositoryId, branch?.name ?? null, definitions, request)
}

/** After unlinking: the repository entries go, except those a workflow uses. */
export async function clearRepositoryCatalog(
  { db, orchestrator }: CatalogImportDeps,
  projectId: string,
  repositoryId: string,
  request: ImportRequest,
): Promise<void> {
  if (orchestrator) await send({ db, orchestrator }, projectId, repositoryId, null, [], request)
}
