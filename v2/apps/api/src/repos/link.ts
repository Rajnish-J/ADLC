// The link between a project and its GitHub repository, and the syncs a person asks for. Linking and unlinking need
// `repo.manage`; asking for a sync needs `code.edit`. The sync runner checks no permission, so it is checked here.
import {
  actorFor,
  can,
  LinkRepositoryInputSchema,
  ProjectRepositorySchema,
  RepoSyncSchema,
  type LinkedRepository,
  type Me,
  type ProjectRepository,
  type RepoSync,
} from '@adlc/contracts'
import { and, asc, eq, gt, isNull, or } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess, type ProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { gitConnections, projectMembers, projectRepositories, projects, repoBranches } from '../db/schema.js'
import { HttpError, notFound, parse } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { auditEntry, lockProject, type Caller, type Transaction } from '../projects/service.js'
import type { RepoSyncRunner, SyncRow } from './jobs.js'
import { parseGitHubRepoUrl } from './url.js'

type RepositoryRow = typeof projectRepositories.$inferSelect

export function presentRepository(row: RepositoryRow): ProjectRepository {
  return ProjectRepositorySchema.parse({
    ...row,
    lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  })
}

function presentSync(row: SyncRow): RepoSync {
  return RepoSyncSchema.parse({
    ...row,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
  })
}

async function findRepository(db: Pick<Db, 'select'>, { project }: ProjectAccess): Promise<RepositoryRow | null> {
  const [row] = await db.select().from(projectRepositories).where(eq(projectRepositories.projectId, project.id))
  return row ?? null
}

/** The linked repository of the project. A 404 when none is linked. */
export async function requireRepository(db: Pick<Db, 'select'>, access: ProjectAccess): Promise<RepositoryRow> {
  const row = await findRepository(db, access)
  if (!row) throw new HttpError(404, 'repository_not_linked', 'No repository is linked to this project.')
  return row
}

/** The linked repository with everything about it, or null. */
export async function getLinkedRepository(db: Db, me: Me, key: string): Promise<ProjectRepository | null> {
  const row = await findRepository(db, await loadProjectAccess(db, me, key))
  return row && presentRepository(row)
}

/** The repositories of the active projects the caller may see, by project key. */
export async function listLinkedRepositories(db: Db, me: Me): Promise<LinkedRepository[]> {
  const rows = await db
    .select({ repository: projectRepositories, projectKey: projects.key, role: projectMembers.role })
    .from(projectRepositories)
    .innerJoin(projects, eq(projects.id, projectRepositories.projectId))
    .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, me.user.id)))
    .where(and(eq(projects.orgId, me.organization.id), isNull(projects.archivedAt)))
    .orderBy(asc(projects.key))
  return rows
    .filter(({ role }) => can(actorFor(me.user, role), 'project.view'))
    .map(({ repository, projectKey }) => ({ ...presentRepository(repository), projectKey }))
}

/** A connection named at linking has to be a working one of the organization, for the owner of the repository. */
async function assertUsableConnection(tx: Transaction, orgId: string, connectionId: string, owner: string) {
  const [connection] = await tx
    .select({ owner: gitConnections.owner })
    .from(gitConnections)
    .where(
      and(
        eq(gitConnections.id, connectionId),
        eq(gitConnections.orgId, orgId),
        isNull(gitConnections.revokedAt),
        or(isNull(gitConnections.expiresAt), gt(gitConnections.expiresAt, new Date())),
      ),
    )
  if (connection?.owner.toLowerCase() !== owner.toLowerCase()) {
    throw new HttpError(422, 'connection_not_usable', `That connection cannot be used for repositories of ${owner}.`)
  }
}

/** Links the repository and queues its first sync, which shows whether GitHub lets the platform read it. */
export async function linkRepository(
  sync: RepoSyncRunner,
  caller: Caller,
  key: string,
  data: unknown,
): Promise<ProjectRepository> {
  const { url, defaultBranch, connectionId } = parse(LinkRepositoryInputSchema, data, 'Give a GitHub repository URL.')
  const { owner, name } = parseGitHubRepoUrl(url)
  const { db, bus } = sync.deps
  const { project, row } = await db.transaction(async (tx) => {
    const access = await lockProject(tx, caller.me, key, 'project.view')
    assertCan(access.actor, 'repo.manage')
    const { project } = access
    if (connectionId) await assertUsableConnection(tx, project.orgId, connectionId, owner)
    const [row] = await tx
      .insert(projectRepositories)
      .values({
        projectId: project.id,
        owner,
        name,
        defaultBranch: defaultBranch ?? null,
        defaultBranchPinned: defaultBranch !== undefined,
        connectionId: connectionId ?? null,
        createdById: caller.me.user.id,
      })
      .onConflictDoNothing()
      .returning()
    if (!row) {
      throw new HttpError(409, 'repository_already_linked', 'This project already has a repository. Unlink it first.')
    }
    await recordAudit(
      tx,
      auditEntry(caller, project, {
        action: 'repository.linked',
        targetType: 'repository',
        targetId: row.id,
        after: { owner, name, defaultBranch: row.defaultBranch },
      }),
    )
    return { project, row }
  })
  announce(bus, caller, project, 'linked')
  await sync.enqueue(row.id, 'link', { requestedById: caller.me.user.id, client: caller.client })
  return presentRepository(row)
}

/** Removes the link with everything mirrored for it, drafts included. Says what was unlinked from which project. */
export async function unlinkRepository(
  db: Db,
  bus: EventBus,
  caller: Caller,
  key: string,
): Promise<{ projectId: string; repositoryId: string }> {
  const { project, repositoryId } = await db.transaction(async (tx) => {
    const access = await lockProject(tx, caller.me, key, 'project.view')
    assertCan(access.actor, 'repo.manage')
    const row = await requireRepository(tx, access)
    await tx.delete(projectRepositories).where(eq(projectRepositories.id, row.id))
    await recordAudit(
      tx,
      auditEntry(caller, access.project, {
        action: 'repository.unlinked',
        targetType: 'repository',
        targetId: row.id,
        before: { owner: row.owner, name: row.name },
      }),
    )
    return { project: access.project, repositoryId: row.id }
  })
  announce(bus, caller, project, 'unlinked')
  return { projectId: project.id, repositoryId }
}

/** Queues a full sync. */
export async function requestSync(sync: RepoSyncRunner, caller: Caller, key: string): Promise<RepoSync> {
  const { db } = sync.deps
  const access = await loadProjectAccess(db, caller.me, key)
  assertCan(access.actor, 'code.edit')
  const { id } = await requireRepository(db, access)
  return presentSync(await sync.enqueue(id, 'manual', { requestedById: caller.me.user.id, client: caller.client }))
}

/** Loads the files of a branch. Null when they are already up to date with the last sync. */
export async function requestBranchIndex(
  sync: RepoSyncRunner,
  caller: Caller,
  key: string,
  branch: string,
): Promise<RepoSync | null> {
  const { db } = sync.deps
  const access = await loadProjectAccess(db, caller.me, key)
  assertCan(access.actor, 'code.edit')
  const repository = await requireRepository(db, access)
  const [known] = await db
    .select({ remoteSha: repoBranches.remoteSha, indexedSha: repoBranches.indexedSha })
    .from(repoBranches)
    .where(and(eq(repoBranches.repositoryId, repository.id), eq(repoBranches.name, branch)))
  if (!known) throw notFound('There is no such branch. Sync the repository to see new ones.')
  if (known.indexedSha === known.remoteSha) return null
  const options = { branch, requestedById: caller.me.user.id, client: caller.client }
  return presentSync(await sync.enqueue(repository.id, 'branch', options))
}

/** Call it after the change is committed. */
function announce(bus: EventBus | undefined, { me }: Caller, project: ProjectAccess['project'], action: string): void {
  bus?.publish({
    orgId: project.orgId,
    projectId: project.id,
    event: { type: 'repo.changed', projectKey: project.key, action, actorId: me.user.id },
  })
}
