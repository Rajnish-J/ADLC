// Reads the repository of a project for a person. Syncs run in jobs.ts; linking comes with the repository endpoints (#26).
import type { Me } from '@adlc/contracts'
import { asc, desc, eq } from 'drizzle-orm'
import { loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { projectRepositories, repoBranches, repoSyncs } from '../db/schema.js'

const MAX_LISTED_BRANCHES = 100
const MAX_LISTED_SYNCS = 20

async function findRepository(db: Db, me: Me, key: string) {
  const { project } = await loadProjectAccess(db, me, key)
  const [row] = await db.select().from(projectRepositories).where(eq(projectRepositories.projectId, project.id))
  return row ?? null
}

/** The linked repository, or null. It says whether a connection is chosen, and nothing about its credential. */
export async function getProjectRepository(db: Db, me: Me, key: string) {
  const row = await findRepository(db, me, key)
  if (!row) return null
  const { provider, owner, name, defaultBranch, status, lastSyncedAt, lastError, connectionId } = row
  return { provider, owner, name, defaultBranch, status, lastSyncedAt, lastError, hasConnection: connectionId !== null }
}

/** The branches at the last sync, the default one first. Empty without a repository. */
export async function listRepositoryBranches(db: Db, me: Me, key: string) {
  const repository = await findRepository(db, me, key)
  if (!repository) return []
  return db
    .select({
      name: repoBranches.name,
      isDefault: repoBranches.isDefault,
      remoteSha: repoBranches.remoteSha,
      commitMessage: repoBranches.commitMessage,
      committedAt: repoBranches.committedAt,
      indexedAt: repoBranches.indexedAt,
      fileCount: repoBranches.fileCount,
    })
    .from(repoBranches)
    .where(eq(repoBranches.repositoryId, repository.id))
    .orderBy(desc(repoBranches.isDefault), asc(repoBranches.name))
    .limit(MAX_LISTED_BRANCHES)
}

/** The latest syncs, the newest first. Empty without a repository. */
export async function listRepositorySyncs(db: Db, me: Me, key: string) {
  const repository = await findRepository(db, me, key)
  if (!repository) return []
  return db
    .select({
      trigger: repoSyncs.trigger,
      branch: repoSyncs.branch,
      status: repoSyncs.status,
      error: repoSyncs.error,
      createdAt: repoSyncs.createdAt,
      finishedAt: repoSyncs.finishedAt,
    })
    .from(repoSyncs)
    .where(eq(repoSyncs.repositoryId, repository.id))
    .orderBy(desc(repoSyncs.createdAt), desc(repoSyncs.id))
    .limit(MAX_LISTED_SYNCS)
}
