// Fills the catalog of a project from the definition files a client sends (#43). Only for a project without a linked
// repository: with one, the files on its default branch decide, and unmerged changes on someone's computer must not
// reach everybody's runs.
import type { CatalogSyncResult, SyncCatalogInput } from '@adlc/contracts'
import { discover } from '@adlc/core/discovery'
import { eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import { projectRepositories } from '../db/schema.js'
import { HttpError } from '../errors.js'
import { orchestratorUnavailable } from '../orchestrator/client.js'
import { auditEntry, type Caller } from '../projects/service.js'
import { hasChanges, importDefinitions } from './importDefinitions.js'
import type { CatalogDeps } from './service.js'

export async function syncCatalog(
  { db, orchestrator }: CatalogDeps,
  caller: Caller,
  key: string,
  { branch, files }: SyncCatalogInput,
): Promise<CatalogSyncResult> {
  const { actor, project } = await loadProjectAccess(db, caller.me, key)
  assertCan(actor, 'agent.configure')
  // A repository linked right after this check replaces the entries with its first sync.
  const [repository] = await db
    .select({ id: projectRepositories.id })
    .from(projectRepositories)
    .where(eq(projectRepositories.projectId, project.id))
  if (repository) {
    throw new HttpError(
      409,
      'repository_linked',
      'This project is linked to a GitHub repository, and takes its agents and skills from the default branch there.',
    )
  }
  if (!orchestrator) throw orchestratorUnavailable('catalog')
  const result = await importDefinitions(orchestrator, project.id, branch, discover(files))
  if (hasChanges(result)) {
    const target = { action: 'project.catalog_synced', targetType: 'project', targetId: project.id }
    await recordAudit(db, auditEntry(caller, project, { ...target, after: { branch, ...result } }))
  }
  return result
}
