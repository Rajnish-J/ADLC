// Commits and branches, made on GitHub as the user (ADR 0009). Each works in a temporary bare repository that is
// deleted afterwards. Nothing is ever forced: when the branch moved on, the drafts are flagged instead.
import {
  CommitInputSchema,
  CommitResultSchema,
  CreateBranchInputSchema,
  REPO_MAX_FILE_BYTES,
  RepoBranchSchema,
  type CommitConflict,
  type CommitResult,
  type RepoBranch,
} from '@adlc/contracts'
import { and, eq, inArray, ne } from 'drizzle-orm'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess, type ProjectAccess } from '../auth/access.js'
import { repoBlobs, repoBranches, repoFileDrafts, repoFiles } from '../db/schema.js'
import { HttpError, notFound, parse } from '../errors.js'
import { auditEntry, type Caller } from '../projects/service.js'
import { GitError, lsRemote, lsTree, runGit, type GitOptions } from './git.js'
import type { RepoSyncRunner } from './jobs.js'
import { requireRepository } from './link.js'
import { NO_BLOB_SHA, remoteUrlOf, type RepositoryRow } from './sync.js'
import { authorizationRequired, userAccessToken } from './userTokens.js'

type DraftRow = typeof repoFileDrafts.$inferSelect

/** A push is tried once more when the branch moved between the fetch and the push. */
const PUSH_ATTEMPTS = 2

/** What a person who may edit code works with: the repository, and GitHub reached as them. */
async function openAsUser(sync: RepoSyncRunner, caller: Caller, key: string) {
  const { db } = sync.deps
  const access = await loadProjectAccess(db, caller.me, key)
  assertCan(access.actor, 'code.edit')
  const repository = await requireRepository(db, access)
  return { access, repository }
}

async function remoteAsUser(sync: RepoSyncRunner, caller: Caller, repository: RepositoryRow) {
  const token = await userAccessToken(sync.deps, caller.me.user.id)
  const remote: GitOptions = { token, allowFile: sync.deps.remoteUrl !== undefined }
  return { url: remoteUrlOf(sync.deps, repository), remote }
}

/** Runs `work` in an empty bare repository that is deleted afterwards. */
async function inBareRepository<T>(
  sync: RepoSyncRunner,
  caller: Caller,
  work: (directory: string) => Promise<T>,
): Promise<T> {
  const workDir = sync.deps.workDir ?? join(tmpdir(), 'adlc-repos')
  await mkdir(workDir, { recursive: true })
  const directory = await mkdtemp(join(workDir, 'commit-'))
  try {
    await runGit(['init', '--bare', '--quiet', directory])
    return await work(directory)
  } catch (error) {
    if (error instanceof GitError && error.unknownToken) {
      // Taken back at GitHub, or over. The next try asks for a new one, if there is a way to.
      sync.deps.github.forgetUserToken(caller.me.user.id)
      throw authorizationRequired()
    }
    throw gitRefused(error)
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

const noSuchBranch = () => new HttpError(404, 'branch_not_found', 'There is no such branch on GitHub.')

/** Fetches the tip of a branch and returns its commit. */
async function fetchTip(url: string, remote: GitOptions, directory: string, branch: string): Promise<string> {
  const { branches } = await lsRemote(url, remote)
  if (!branches.has(branch)) throw noSuchBranch()
  const refspec = `+refs/heads/${branch}:refs/adlc/tip`
  const fetch = ['fetch', '--depth=1', '--no-tags', '--no-recurse-submodules', '--quiet', url, refspec]
  await runGit(fetch, { ...remote, cwd: directory })
  return (await runGit(['rev-parse', 'refs/adlc/tip'], { cwd: directory })).toString('utf8').trim()
}

/** A failure of git while acting as the user, as the answer to a request. */
function gitRefused(error: unknown): unknown {
  if (!(error instanceof GitError)) return error
  if (error.kind === 'protected') return new HttpError(403, 'branch_protected', error.message)
  // GitHub says "not found" for a private repository the account cannot see.
  if (error.kind === 'forbidden' || error.kind === 'auth' || error.kind === 'not_found') {
    return new HttpError(403, 'github_write_denied', 'GitHub does not let your account write to this repository.')
  }
  if (error.kind === 'network' || error.kind === 'timeout') {
    return new HttpError(502, 'github_unreachable', 'GitHub could not be reached. Try again.')
  }
  return error
}

const conflictOf = (details: CommitConflict[]) =>
  new HttpError(409, 'commit_conflict', 'These files changed on GitHub since you started editing them.', details)

async function ownDrafts(
  sync: RepoSyncRunner,
  repository: RepositoryRow,
  userId: string,
  branch: string,
  paths: string[],
) {
  const drafts = await sync.deps.db
    .select()
    .from(repoFileDrafts)
    .where(
      and(
        eq(repoFileDrafts.repositoryId, repository.id),
        eq(repoFileDrafts.userId, userId),
        eq(repoFileDrafts.branch, branch),
        inArray(repoFileDrafts.path, paths),
      ),
    )
  if (drafts.length !== paths.length) throw notFound('There is no draft for some of these files.')
  const flagged = drafts.filter(({ conflictBlobSha }) => conflictBlobSha !== null)
  if (flagged.length > 0) {
    throw conflictOf(
      flagged.map(({ path, baseBlobSha, conflictBlobSha }) => ({
        path,
        baseBlobSha,
        currentBlobSha: conflictBlobSha === NO_BLOB_SHA ? null : conflictBlobSha,
      })),
    )
  }
  return drafts
}

interface Written {
  draft: DraftRow
  mode: string
  blobSha: string
}

interface Committed {
  sha: string
  parent: string
  files: Written[]
}

/** Builds the commit on the tip and pushes it. Returns the conflicts instead when a file is not what it was. */
async function commitOnTip(
  { url, remote }: { url: string; remote: GitOptions },
  directory: string,
  branch: string,
  drafts: DraftRow[],
  message: string,
  author: { name: string; email: string },
): Promise<Committed | CommitConflict[]> {
  const parent = await fetchTip(url, remote, directory, branch)
  const tree = new Map((await lsTree(parent, { cwd: directory })).map((entry) => [entry.path, entry]))
  const conflicts = drafts.flatMap(({ path, baseBlobSha }) => {
    const entry = tree.get(path)
    const unchanged = entry?.sha === baseBlobSha && entry.mode.startsWith('100')
    return unchanged ? [] : [{ path, baseBlobSha, currentBlobSha: entry?.sha ?? null }]
  })
  if (conflicts.length > 0) return conflicts

  const local: GitOptions = {
    cwd: directory,
    env: {
      GIT_INDEX_FILE: join(directory, 'adlc-index'),
      GIT_AUTHOR_NAME: author.name,
      GIT_AUTHOR_EMAIL: author.email,
      GIT_COMMITTER_NAME: author.name,
      GIT_COMMITTER_EMAIL: author.email,
    },
  }
  const out = async (args: string[], input?: string) =>
    (await runGit(args, input === undefined ? local : { ...local, input })).toString('utf8').trim()

  await out(['read-tree', parent])
  const files: Written[] = []
  for (const draft of drafts) {
    const { mode } = tree.get(draft.path)!
    const blobSha = await out(['hash-object', '-w', '--stdin', '--no-filters'], draft.content)
    await out(['update-index', '--cacheinfo', `${mode},${blobSha},${draft.path}`])
    files.push({ draft, mode, blobSha })
  }
  const written = await out(['write-tree'])
  if (written === (await out(['rev-parse', `${parent}^{tree}`]))) {
    throw new HttpError(400, 'nothing_to_commit', 'These files are the same as on the branch.')
  }
  const sha = await out(['-c', 'commit.gpgsign=false', 'commit-tree', written, '-p', parent, '-F', '-'], message)
  await runGit(['push', '--quiet', url, `${sha}:refs/heads/${branch}`], { ...remote, cwd: directory })
  return { sha, parent, files }
}

/**
 * Brings the platform's copy along, so that the next read shows the commit. The copy of a branch that was already
 * behind is left to the next sync.
 */
async function mirrorCommit(
  sync: RepoSyncRunner,
  caller: Caller,
  project: ProjectAccess['project'],
  repository: RepositoryRow,
  branch: string,
  message: string,
  { sha, parent, files }: Committed,
): Promise<void> {
  await sync.deps.db.transaction(async (tx) => {
    // The same lock as a sync and a save, so that neither slips in between.
    const [row] = await tx
      .select()
      .from(repoBranches)
      .where(and(eq(repoBranches.repositoryId, repository.id), eq(repoBranches.name, branch)))
      .for('update')
    if (row?.indexedSha === parent) {
      for (const { draft, blobSha } of files) {
        const size = Buffer.byteLength(draft.content)
        const stored = size <= REPO_MAX_FILE_BYTES
        if (stored) {
          await tx
            .insert(repoBlobs)
            .values({ repositoryId: repository.id, sha: blobSha, size, content: draft.content })
            .onConflictDoNothing()
        }
        await tx
          .update(repoFiles)
          .set({ blobSha, size, status: stored ? 'stored' : 'too_large' })
          .where(and(eq(repoFiles.branchId, row.id), eq(repoFiles.path, draft.path)))
      }
      await tx
        .update(repoBranches)
        .set({
          remoteSha: sha,
          indexedSha: sha,
          indexedAt: new Date(),
          commitMessage: message.split('\n')[0]!,
          commitAuthor: caller.me.user.displayName,
          committedAt: new Date(),
        })
        .where(eq(repoBranches.id, row.id))
    }
    for (const { draft, blobSha } of files) {
      // A draft saved again while this ran is kept, and flagged below.
      await tx
        .delete(repoFileDrafts)
        .where(and(eq(repoFileDrafts.id, draft.id), eq(repoFileDrafts.content, draft.content)))
      // Everyone else editing the file started from a version that is now old.
      await tx
        .update(repoFileDrafts)
        .set({ conflictBlobSha: blobSha })
        .where(
          and(
            eq(repoFileDrafts.repositoryId, repository.id),
            eq(repoFileDrafts.branch, branch),
            eq(repoFileDrafts.path, draft.path),
            ne(repoFileDrafts.baseBlobSha, blobSha),
          ),
        )
    }
    await recordAudit(
      tx,
      auditEntry(caller, project, {
        action: 'code.committed',
        targetType: 'repository',
        targetId: repository.id,
        after: { branch, sha, paths: files.map(({ draft }) => draft.path) },
      }),
    )
  })
}

/** Flags the drafts that no longer fit the branch, so that the person sees why. */
async function flagConflicts(sync: RepoSyncRunner, drafts: DraftRow[], conflicts: CommitConflict[]): Promise<void> {
  const { db } = sync.deps
  for (const { path, currentBlobSha } of conflicts) {
    const draft = drafts.find((entry) => entry.path === path)!
    const moved = currentBlobSha ?? NO_BLOB_SHA
    // A change of the mode alone leaves the text as it was.
    if (moved === draft.baseBlobSha) continue
    await db.update(repoFileDrafts).set({ conflictBlobSha: moved }).where(eq(repoFileDrafts.id, draft.id))
  }
}

const announce = (sync: RepoSyncRunner, caller: Caller, project: ProjectAccess['project'], action: string) =>
  sync.deps.bus?.publish({
    orgId: project.orgId,
    projectId: project.id,
    event: { type: 'repo.changed', projectKey: project.key, action, actorId: caller.me.user.id },
  })

const resync = (sync: RepoSyncRunner, caller: Caller, repository: RepositoryRow) =>
  sync.enqueue(repository.id, 'commit', { requestedById: caller.me.user.id, client: caller.client })

/** Commits the caller's drafts of these files to the branch they are on, and pushes. */
export async function commitDrafts(
  sync: RepoSyncRunner,
  caller: Caller,
  key: string,
  data: unknown,
): Promise<CommitResult> {
  const { branch, message, paths } = parse(CommitInputSchema, data, 'Give the branch, a message and the files.')
  const { access, repository } = await openAsUser(sync, caller, key)
  const drafts = await ownDrafts(sync, repository, caller.me.user.id, branch, paths)
  const remote = await remoteAsUser(sync, caller, repository)
  const { user } = caller.me
  // git refuses angle brackets and an empty name.
  const author = { name: user.displayName.replace(/[<>\n]/g, '').trim() || user.email, email: user.email }

  const result = await inBareRepository(sync, caller, async (directory) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await commitOnTip(remote, directory, branch, drafts, message, author)
      } catch (error) {
        if (!(error instanceof GitError) || error.kind !== 'rejected') throw error
        if (attempt === PUSH_ATTEMPTS) {
          throw new HttpError(409, 'branch_moving', 'The branch keeps changing. Try again in a moment.')
        }
      }
    }
  })
  if (Array.isArray(result)) {
    await flagConflicts(sync, drafts, result)
    await resync(sync, caller, repository)
    throw conflictOf(result)
  }

  await mirrorCommit(sync, caller, access.project, repository, branch, message, result)
  announce(sync, caller, access.project, 'committed')
  await resync(sync, caller, repository)
  return CommitResultSchema.parse({
    sha: result.sha,
    branch,
    paths,
    webUrl: `https://github.com/${repository.owner}/${repository.name}/commit/${result.sha}`,
  })
}

const branchExists = () => new HttpError(409, 'branch_exists', 'There already is a branch with that name.')

const presentBranch = (row: typeof repoBranches.$inferSelect): RepoBranch =>
  RepoBranchSchema.parse({
    ...row,
    indexedAt: row.indexedAt?.toISOString() ?? null,
    committedAt: row.committedAt?.toISOString() ?? null,
  })

/** Creates a branch on GitHub at the tip of another. */
export async function createBranch(
  sync: RepoSyncRunner,
  caller: Caller,
  key: string,
  data: unknown,
): Promise<RepoBranch> {
  const { name, from } = parse(CreateBranchInputSchema, data, 'Give the new name and the branch to start from.')
  const { access, repository } = await openAsUser(sync, caller, key)
  const { url, remote } = await remoteAsUser(sync, caller, repository)

  const sha = await inBareRepository(sync, caller, async (directory) => {
    const { branches } = await lsRemote(url, remote)
    if (branches.has(name)) throw branchExists()
    const tip = await fetchTip(url, remote, directory, from)
    // The empty lease means: only when the branch does not exist.
    const push = ['push', '--quiet', `--force-with-lease=refs/heads/${name}:`, url, `${tip}:refs/heads/${name}`]
    try {
      await runGit(push, { ...remote, cwd: directory })
    } catch (error) {
      if (error instanceof GitError && error.kind === 'rejected') throw branchExists()
      throw error
    }
    return tip
  })

  const row = await sync.deps.db.transaction(async (tx) => {
    const ofRepository = eq(repoBranches.repositoryId, repository.id)
    const [source] = await tx
      .select()
      .from(repoBranches)
      .where(and(ofRepository, eq(repoBranches.name, from)))
      .for('update')
    // The files are the same, so they are copied when the platform holds those of this commit.
    const copy = source?.indexedSha === sha ? source : null
    const indexed = copy && {
      indexedSha: sha,
      indexedAt: new Date(),
      commitMessage: copy.commitMessage,
      commitAuthor: copy.commitAuthor,
      committedAt: copy.committedAt,
      fileCount: copy.fileCount,
      ignoredCount: copy.ignoredCount,
    }
    const [created] = await tx
      .insert(repoBranches)
      .values({ repositoryId: repository.id, name, remoteSha: sha, ...indexed })
      .onConflictDoNothing()
      .returning()
    if (created && copy) {
      const files = await tx.select().from(repoFiles).where(eq(repoFiles.branchId, copy.id))
      for (let i = 0; i < files.length; i += 1000) {
        await tx.insert(repoFiles).values(files.slice(i, i + 1000).map((file) => ({ ...file, branchId: created.id })))
      }
    }
    await recordAudit(
      tx,
      auditEntry(caller, access.project, {
        action: 'code.branch_created',
        targetType: 'repository',
        targetId: repository.id,
        after: { name, from, sha },
      }),
    )
    // A sync that saw the new branch first has added the row already.
    const [existing] = created
      ? [created]
      : await tx
          .select()
          .from(repoBranches)
          .where(and(ofRepository, eq(repoBranches.name, name)))
    return existing!
  })
  announce(sync, caller, access.project, 'branch_created')
  return presentBranch(row)
}
