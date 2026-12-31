// What a project says it needs, as its repository has it (ADR 0014). Read from the files that the platform holds, so
// GitHub is not asked. A project without a description gets a proposal made from its other files.
import { environmentSettingsOf, type Me, type ProjectEnvironment } from '@adlc/contracts'
import {
  ENVIRONMENT_FILE,
  LOCK_FILES,
  parseEnvironment,
  PROPOSAL_FILES,
  proposeEnvironment,
} from '@adlc/core/environment'
import { and, asc, desc, eq, inArray, not, or, sql } from 'drizzle-orm'
import { loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { projectRepositories, repoBlobs, repoBranches, repoFiles } from '../db/schema.js'

/** More of them come from examples and copies, and say nothing about the project. */
const FILES_READ = 60

const NOTHING = { branch: null, url: null, description: null, problems: [], proposal: null } satisfies Omit<
  ProjectEnvironment,
  'status'
>

export async function getDescription(db: Db, me: Me, key: string): Promise<ProjectEnvironment> {
  const { project } = await loadProjectAccess(db, me, key)
  const [repository] = await db.select().from(projectRepositories).where(eq(projectRepositories.projectId, project.id))
  if (!repository) return { status: 'no_repository', ...NOTHING }
  const name = repository.defaultBranch
  const [branch] = name
    ? await db
        .select({ id: repoBranches.id, indexedSha: repoBranches.indexedSha })
        .from(repoBranches)
        .where(and(eq(repoBranches.repositoryId, repository.id), eq(repoBranches.name, name)))
    : []
  if (!name || !branch?.indexedSha) return { status: 'not_loaded', ...NOTHING, branch: name }

  const files = await db
    .select({ path: repoFiles.path, content: repoBlobs.content })
    .from(repoFiles)
    .leftJoin(
      repoBlobs,
      and(
        eq(repoBlobs.repositoryId, repository.id),
        eq(repoBlobs.sha, repoFiles.blobSha),
        // Only the place of a lock file matters, and it can be very long.
        not(inArray(repoFiles.name, Object.values(LOCK_FILES))),
      ),
    )
    .where(
      and(
        eq(repoFiles.branchId, branch.id),
        eq(repoFiles.type, 'file'),
        or(eq(repoFiles.path, ENVIRONMENT_FILE), inArray(repoFiles.name, [...PROPOSAL_FILES])),
      ),
    )
    // The description, and then what is near the root.
    .orderBy(desc(eq(repoFiles.path, ENVIRONMENT_FILE)), asc(sql`length(${repoFiles.path})`), asc(repoFiles.path))
    .limit(FILES_READ)
  const own = files.find(({ path }) => path === ENVIRONMENT_FILE)
  const branchPath = name.split('/').map(encodeURIComponent).join('/')
  const url = `https://github.com/${repository.owner}/${repository.name}/blob/${branchPath}/${ENVIRONMENT_FILE}`
  if (!own) {
    const others = files.map(({ path, content }) => ({ path, content: content ?? '' }))
    const containers = environmentSettingsOf(project.settings).drivers.includes('container')
    const { text } = proposeEnvironment(others, { containers })
    return { status: 'missing', ...NOTHING, branch: name, proposal: text }
  }
  const parsed = parseEnvironment(own.content ?? '')
  return parsed.description
    ? { status: 'found', ...NOTHING, branch: name, url, description: parsed.description }
    : { status: 'invalid', ...NOTHING, branch: name, url, problems: parsed.problems }
}
