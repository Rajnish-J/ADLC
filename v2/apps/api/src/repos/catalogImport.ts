// Imports the agents and skills of a repository's default branch into the project's catalog. The files come from the
// platform's mirror, are only parsed, and the orchestrator writes the result (it owns the catalog).
import type { AuditClient, CatalogSyncResult } from '@adlc/contracts'
import { discover, adapterFor, type Definition, type SourceFile } from '@adlc/core/discovery'
import { and, eq, inArray } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import { hasChanges, importDefinitions } from '../catalog/importDefinitions.js'
import type { Db } from '../db/client.js'
import { projectRepositories, projects, repoBlobs, repoBranches, repoFiles } from '../db/schema.js'
import type { OrchestratorClient } from '../orchestrator/client.js'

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
): Promise<CatalogSyncResult> {
  const stats = await importDefinitions(orchestrator, projectId, branch, definitions)
  if (hasChanges(stats)) {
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
): Promise<CatalogSyncResult | null> {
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
