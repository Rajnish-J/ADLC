// The zip of a branch, for every member who may read the code. GitHub makes it of what is committed. It is passed on
// while it arrives, so its size does not matter here, and no address or token of GitHub reaches the browser.
import { RepositoryArchiveQuerySchema } from '@adlc/contracts'
import { and, eq } from 'drizzle-orm'
import type { Readable } from 'node:stream'
import { recordAudit } from '../audit/record.js'
import { loadProjectAccess } from '../auth/access.js'
import { repoBranches } from '../db/schema.js'
import { HttpError, parse } from '../errors.js'
import { auditEntry, type Caller } from '../projects/service.js'
import { repositoryToken, type ProviderDeps } from './connections.js'
import { pathOf } from './delivery.js'
import { requireRepository } from './link.js'

/** A name that every system takes, and that cannot end the header it is in. */
export const archiveName = (repository: string, branch: string): string =>
  `${`${repository}-${branch}`.replace(/[^A-Za-z0-9._-]+/g, '-')}.zip`

/** Null when it was only asked whether the download would work. */
export async function downloadArchive(
  deps: ProviderDeps,
  caller: Caller,
  key: string,
  query: unknown,
): Promise<{ file: Readable; name: string } | null> {
  const { branch, check } = parse(RepositoryArchiveQuerySchema, query)
  const access = await loadProjectAccess(deps.db, caller.me, key)
  const repository = await requireRepository(deps.db, access)
  const [known] = await deps.db
    .select({ name: repoBranches.name })
    .from(repoBranches)
    .where(and(eq(repoBranches.repositoryId, repository.id), eq(repoBranches.name, branch)))
  if (!known) throw new HttpError(404, 'branch_not_found', 'There is no such branch.')
  const ref = `refs/heads/${known.name}`.split('/').map(encodeURIComponent).join('/')
  const file = await deps.github
    .archive(`${pathOf(repository)}/zipball/${ref}`, await repositoryToken(deps, repository), {
      check: check === 'true',
    })
    .catch((error) => {
      if (error instanceof HttpError && error.code === 'github_not_found') {
        throw new HttpError(
          404,
          'github_not_found',
          'GitHub does not give this branch. It may be deleted or empty, or the connection cannot read the repository any more.',
        )
      }
      throw error
    })
  if (!file) return null
  try {
    await deps.db.transaction((tx) =>
      recordAudit(
        tx,
        auditEntry(caller, access.project, {
          action: 'repository.downloaded',
          targetType: 'repository',
          targetId: repository.id,
          after: { branch: known.name },
        }),
      ),
    )
  } catch (error) {
    file.destroy()
    throw error
  }
  return { file, name: archiveName(repository.name, known.name) }
}
