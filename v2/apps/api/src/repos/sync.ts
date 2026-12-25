// Brings the platform's copy of a repository up to date:
//   1. ls-remote gives every branch and its tip, without downloading anything.
//   2. The default branch and every branch someone opened are indexed again when their tip moved.
//   3. One shallow fetch into a temporary bare repository, which is deleted afterwards. Nothing is checked out.
//   4. Per branch: list the tree, apply the ignore and secret rules, and read only the files the database lacks.
//   5. Drop the text nothing refers to any more.
import {
  REPO_MAX_FILE_BYTES,
  REPO_MAX_FILES,
  type AuditClient,
  type RepoBranchSyncStats,
  type RepoFileStatus,
  type RepoSyncStats,
  type RepoSyncTrigger,
} from '@adlc/contracts'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { recordAudit } from '../audit/record.js'
import type { Db } from '../db/client.js'
import { projectRepositories, projects, repoBlobs, repoBranches, repoFileDrafts, repoFiles } from '../db/schema.js'
import { HttpError } from '../errors.js'
import type { Transaction } from '../projects/service.js'
import { repositoryToken, type ProviderDeps } from './connections.js'
import { catFiles, lsRemote, lsTree, runGit, type GitOptions, type TreeEntry } from './git.js'
import { gitignoreDir, IgnoreRules } from './ignoreRules.js'

export type RepositoryRow = typeof projectRepositories.$inferSelect
type BranchRow = typeof repoBranches.$inferSelect
type FileRow = typeof repoFiles.$inferInsert

export interface SyncDeps extends ProviderDeps {
  /** Tests fetch from a repository on disk instead of GitHub. */
  remoteUrl?: (repository: RepositoryRow) => string
  /** Where the temporary repositories are made. */
  workDir?: string
  /** A branch with more files than this, after .gitignore, is refused. */
  maxFiles?: number
}

export const remoteUrlOf = (deps: SyncDeps, repository: RepositoryRow): string =>
  deps.remoteUrl?.(repository) ?? `https://github.com/${repository.owner}/${repository.name}.git`

export interface SyncJob {
  id: string
  repositoryId: string
  trigger: RepoSyncTrigger
  /** The one branch to index. Null for a full sync. */
  branch: string | null
  requestedById: string | null
  client: AuditClient
}

/** git's id for "no object". A draft whose file or branch is gone is flagged with it. */
export const NO_BLOB_SHA = '0'.repeat(40)

/** Bytes and objects read by one `cat-file` call. */
const READ_BATCH_BYTES = 16 * 1024 * 1024
const READ_BATCH_OBJECTS = 500
const CHUNK = 1000

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** The text, keeping a byte order mark so that an edit writes the same bytes back. */
function readText(content: Buffer): { status: 'binary' | 'non_utf8' } | { status: 'stored'; text: string } {
  // A NUL byte means binary, and Postgres cannot hold one anyway.
  if (content.includes(0)) return { status: 'binary' }
  try {
    return { status: 'stored', text: utf8.decode(content) }
  } catch {
    return { status: 'non_utf8' }
  }
}

function chunks<T>(items: T[], size = CHUNK): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))
}

/** GitHub's default branch, or a usual name when it advertises none. */
function pickDefault(head: string | null, branches: ReadonlyMap<string, string>): string | null {
  if (head && branches.has(head)) return head
  return ['main', 'master', 'develop'].find((name) => branches.has(name)) ?? [...branches.keys()].sort()[0] ?? null
}

export async function runSync(deps: SyncDeps, job: SyncJob, signal?: AbortSignal): Promise<RepoSyncStats> {
  const { db } = deps
  const [repository] = await db.select().from(projectRepositories).where(eq(projectRepositories.id, job.repositoryId))
  if (!repository) throw new HttpError(404, 'not_found', 'The repository was disconnected.')
  const url = remoteUrlOf(deps, repository)
  const remote: GitOptions = {
    token: await repositoryToken(deps, repository),
    signal,
    allowFile: deps.remoteUrl !== undefined,
  }

  const { head, branches: tips } = await lsRemote(url, remote)
  const pinned = repository.defaultBranchPinned ? repository.defaultBranch : null
  if (pinned && !tips.has(pinned)) {
    throw new HttpError(422, 'branch_not_found', `The default branch "${pinned}" does not exist on GitHub.`)
  }
  const branches = await reconcileBranches(db, repository, tips, pinned ?? pickDefault(head, tips))

  if (job.branch !== null && !tips.has(job.branch)) {
    throw new HttpError(422, 'branch_not_found', `The branch "${job.branch}" does not exist on GitHub.`)
  }
  const wanted = branches.filter((branch) =>
    job.branch === null ? branch.isDefault || branch.indexedSha !== null : branch.name === job.branch,
  )
  const moved = wanted.filter((branch) => branch.indexedSha !== branch.remoteSha)

  const stats: RepoBranchSyncStats[] = []
  if (moved.length > 0) {
    const workDir = deps.workDir ?? join(tmpdir(), 'adlc-repos')
    await mkdir(workDir, { recursive: true })
    const directory = await mkdtemp(join(workDir, 'sync-'))
    try {
      await runGit(['init', '--bare', '--quiet', directory], { signal })
      const refs = moved.map((branch, i) => `+refs/heads/${branch.name}:refs/adlc/${i}`)
      const fetch = ['fetch', '--depth=1', '--no-tags', '--no-recurse-submodules', '--quiet', url, ...refs]
      await runGit(fetch, { ...remote, cwd: directory })
      for (const [i, branch] of moved.entries()) {
        stats.push(await indexBranch(deps, branch, `refs/adlc/${i}`, { cwd: directory, signal }))
      }
    } finally {
      await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
  }

  await collectGarbage(db, repository.id)
  await finish(db, repository, job, stats)
  return { branches: stats, catalog: null }
}

/** Marks the drafts of these branches, whose files are gone from GitHub. The text someone wrote is kept. */
async function orphanDrafts(tx: Transaction, repositoryId: string, branches: string[]): Promise<void> {
  await tx
    .update(repoFileDrafts)
    .set({ conflictBlobSha: NO_BLOB_SHA })
    .where(and(eq(repoFileDrafts.repositoryId, repositoryId), inArray(repoFileDrafts.branch, branches)))
}

/** Mirrors the list of branches: adds new ones, moves tips and drops the deleted ones with their files. */
async function reconcileBranches(
  db: Db,
  repository: RepositoryRow,
  tips: ReadonlyMap<string, string>,
  defaultBranch: string | null,
): Promise<BranchRow[]> {
  return db.transaction(async (tx) => {
    const ofRepository = eq(repoBranches.repositoryId, repository.id)
    const existing = await tx.select().from(repoBranches).where(ofRepository)
    const gone = existing.filter(({ name }) => !tips.has(name))
    if (gone.length > 0) {
      await tx.delete(repoBranches).where(
        inArray(
          repoBranches.id,
          gone.map(({ id }) => id),
        ),
      )
      await orphanDrafts(
        tx,
        repository.id,
        gone.map(({ name }) => name),
      )
    }
    const byName = new Map(existing.map((branch) => [branch.name, branch]))
    for (const [name, remoteSha] of tips) {
      const isDefault = name === defaultBranch
      const row = byName.get(name)
      if (!row) {
        await tx.insert(repoBranches).values({ repositoryId: repository.id, name, remoteSha, isDefault })
      } else if (row.remoteSha !== remoteSha || row.isDefault !== isDefault) {
        await tx.update(repoBranches).set({ remoteSha, isDefault }).where(eq(repoBranches.id, row.id))
      }
    }
    await tx.update(projectRepositories).set({ defaultBranch }).where(eq(projectRepositories.id, repository.id))
    return tx.select().from(repoBranches).where(ofRepository)
  })
}

/** What was decided before about these files, on any branch of the repository, so that they are not read again. */
async function knownStatuses(db: Db, repositoryId: string, shas: string[]): Promise<Map<string, RepoFileStatus>> {
  const known = new Map<string, RepoFileStatus>()
  for (const part of chunks(shas)) {
    const unreadable = await db
      .selectDistinct({ sha: repoFiles.blobSha, status: repoFiles.status })
      .from(repoFiles)
      .innerJoin(repoBranches, eq(repoBranches.id, repoFiles.branchId))
      .where(
        and(
          eq(repoBranches.repositoryId, repositoryId),
          inArray(repoFiles.blobSha, part),
          inArray(repoFiles.status, ['binary', 'non_utf8']),
        ),
      )
    for (const { sha, status } of unreadable) known.set(sha!, status!)
    const stored = await db
      .select({ sha: repoBlobs.sha })
      .from(repoBlobs)
      .where(and(eq(repoBlobs.repositoryId, repositoryId), inArray(repoBlobs.sha, part)))
    for (const { sha } of stored) known.set(sha, 'stored')
  }
  return known
}

/** Reads the files the database lacks, stores the text ones and returns what each one is. */
async function storeBlobs(
  db: Db,
  repositoryId: string,
  files: TreeEntry[],
  local: GitOptions,
): Promise<Map<string, RepoFileStatus>> {
  const sizes = new Map(files.map(({ sha, size }) => [sha, size]))
  const statuses = await knownStatuses(db, repositoryId, [...sizes.keys()])
  let batch: string[] = []
  let bytes = 0
  const flush = async () => {
    const contents = await catFiles(batch, local)
    const rows: (typeof repoBlobs.$inferInsert)[] = []
    for (const [sha, content] of contents) {
      const read = readText(content)
      statuses.set(sha, read.status)
      if (read.status === 'stored') rows.push({ repositoryId, sha, size: content.length, content: read.text })
    }
    if (rows.length > 0) await db.insert(repoBlobs).values(rows).onConflictDoNothing()
    batch = []
    bytes = 0
  }
  for (const [sha, size] of sizes) {
    if (statuses.has(sha)) continue
    batch.push(sha)
    bytes += size
    if (bytes >= READ_BATCH_BYTES || batch.length >= READ_BATCH_OBJECTS) await flush()
  }
  await flush()
  return statuses
}

/** The status of a file that is decided without reading it, or null. */
function statusWithoutReading(entry: TreeEntry, secret: boolean): RepoFileStatus | null {
  if (entry.type === 'commit') return 'submodule'
  if (entry.mode === '120000') return 'symlink'
  if (secret) return 'secret'
  return entry.size > REPO_MAX_FILE_BYTES ? 'too_large' : null
}

async function readIgnoreRules(entries: TreeEntry[], local: GitOptions): Promise<IgnoreRules> {
  const files = entries.filter(
    (entry) => entry.mode.startsWith('100') && gitignoreDir(entry.path) !== null && entry.size <= REPO_MAX_FILE_BYTES,
  )
  const contents = await catFiles([...new Set(files.map(({ sha }) => sha))], local)
  return new IgnoreRules(
    new Map(files.map(({ path, sha }) => [gitignoreDir(path)!, contents.get(sha)?.toString('utf8') ?? ''])),
  )
}

async function indexBranch(
  deps: SyncDeps,
  branch: BranchRow,
  ref: string,
  local: GitOptions,
): Promise<RepoBranchSyncStats> {
  const { db, maxFiles = REPO_MAX_FILES } = deps
  const log = await runGit(['log', '-1', '--format=%H%x00%an%x00%cI%x00%s', ref, '--'], local)
  const [sha, author, committedAt, subject] = log.toString('utf8').trim().split('\0') as [
    string,
    string,
    string,
    string,
  ]
  const entries = await lsTree(sha, local)
  const rules = await readIgnoreRules(entries, local)

  let ignored = 0
  const kept: { entry: TreeEntry; status: RepoFileStatus | null }[] = []
  for (const entry of entries) {
    const kind = rules.classify(entry.path)
    if (kind === 'ignored') ignored++
    else kept.push({ entry, status: statusWithoutReading(entry, kind === 'secret') })
  }
  if (kept.length > maxFiles) {
    throw new HttpError(
      422,
      'repo_too_large',
      `The branch "${branch.name}" has ${kept.length} files after .gitignore. The limit is ${maxFiles}.`,
    )
  }

  const unread = kept.filter(({ status }) => status === null).map(({ entry }) => entry)
  const read = await storeBlobs(db, branch.repositoryId, unread, local)

  // A row for every file, and one for every folder that holds one.
  const rows = new Map<string, FileRow>()
  for (const { entry, status } of kept) {
    const parts = entry.path.split('/')
    const dirOf = (length: number) => parts.slice(0, length - 1).join('/')
    for (let i = 1; i < parts.length; i++) {
      const path = parts.slice(0, i).join('/')
      const folder = { type: 'dir' as const, mode: '040000', blobSha: null, size: 0, status: null }
      rows.set(path, { branchId: branch.id, path, dir: dirOf(i), name: parts[i - 1]!, ...folder })
    }
    rows.set(entry.path, {
      branchId: branch.id,
      path: entry.path,
      dir: dirOf(parts.length),
      name: parts.at(-1)!,
      type: 'file',
      mode: entry.mode,
      blobSha: entry.sha,
      size: entry.size,
      status: status ?? read.get(entry.sha) ?? 'binary',
    })
  }

  const changes = await db.transaction(async (tx) => {
    // Saving a draft locks the branch too, so it cannot slip between the new files and the check of the drafts.
    await tx.select({ id: repoBranches.id }).from(repoBranches).where(eq(repoBranches.id, branch.id)).for('update')
    const result = await replaceFiles(tx, branch.id, rows)
    await flagDrafts(tx, branch, rows)
    await tx
      .update(repoBranches)
      .set({
        remoteSha: sha,
        indexedSha: sha,
        indexedAt: new Date(),
        commitMessage: subject,
        commitAuthor: author,
        committedAt: new Date(committedAt),
        fileCount: kept.length,
        ignoredCount: ignored,
      })
      .where(eq(repoBranches.id, branch.id))
    return result
  })

  let stored = 0
  const notStored: RepoBranchSyncStats['notStored'] = {}
  for (const { status } of rows.values()) {
    if (status === 'stored') stored++
    else if (status) notStored[status] = (notStored[status] ?? 0) + 1
  }
  return { name: branch.name, sha, files: kept.length, stored, ...changes, ignored, notStored }
}

/** Writes only the rows that differ from what is stored. The counts are of files. */
async function replaceFiles(tx: Transaction, branchId: string, next: ReadonlyMap<string, FileRow>) {
  const current = await tx.select().from(repoFiles).where(eq(repoFiles.branchId, branchId))
  const byPath = new Map(current.map((row) => [row.path, row]))
  const gone = current.filter(({ path }) => !next.has(path))
  const added: FileRow[] = []
  const changed: FileRow[] = []
  for (const row of next.values()) {
    const before = byPath.get(row.path)
    if (!before) added.push(row)
    else if (
      before.type !== row.type ||
      before.blobSha !== row.blobSha ||
      before.status !== row.status ||
      before.mode !== row.mode
    ) {
      changed.push(row)
    }
  }
  const replaced = [...gone, ...changed].map(({ path }) => path)
  for (const part of chunks(replaced)) {
    await tx.delete(repoFiles).where(and(eq(repoFiles.branchId, branchId), inArray(repoFiles.path, part)))
  }
  for (const part of chunks([...added, ...changed])) await tx.insert(repoFiles).values(part)
  const files = (rows: { type: string }[]) => rows.filter(({ type }) => type === 'file').length
  return { added: files(added), changed: files(changed), removed: files(gone) }
}

/** A draft whose file is no longer what the edit started from is flagged, never overwritten. */
async function flagDrafts(tx: Transaction, branch: BranchRow, files: ReadonlyMap<string, FileRow>): Promise<void> {
  const drafts = await tx
    .select({ id: repoFileDrafts.id, path: repoFileDrafts.path, base: repoFileDrafts.baseBlobSha })
    .from(repoFileDrafts)
    .where(and(eq(repoFileDrafts.repositoryId, branch.repositoryId), eq(repoFileDrafts.branch, branch.name)))
  for (const draft of drafts) {
    const current = files.get(draft.path)?.blobSha ?? NO_BLOB_SHA
    await tx
      .update(repoFileDrafts)
      .set({ conflictBlobSha: current === draft.base ? null : current })
      .where(eq(repoFileDrafts.id, draft.id))
  }
}

/** Drops the text that no stored file and no draft refers to. A file listed as secret does not keep text alive. */
async function collectGarbage(db: Db, repositoryId: string): Promise<void> {
  await db.execute(sql`
    delete from repo_blobs b
    where b.repository_id = ${repositoryId}
      and not exists (
        select 1 from repo_files f join repo_branches br on br.id = f.branch_id
        where br.repository_id = ${repositoryId} and f.blob_sha = b.sha and f.status = 'stored')
      and not exists (
        select 1 from repo_file_drafts d where d.repository_id = ${repositoryId} and d.base_blob_sha = b.sha)`)
}

/** Notes when the sync succeeded, and records it when a person asked for it. */
async function finish(db: Db, repository: RepositoryRow, job: SyncJob, stats: RepoBranchSyncStats[]): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(projectRepositories)
      .set({ lastSyncedAt: new Date(), updatedAt: new Date() })
      .where(eq(projectRepositories.id, repository.id))
    if (job.trigger !== 'link' && job.trigger !== 'manual') return
    const [project] = await tx.select().from(projects).where(eq(projects.id, repository.projectId))
    if (!project) return
    await recordAudit(tx, {
      orgId: project.orgId,
      projectId: project.id,
      actorId: job.requestedById,
      client: job.client,
      action: 'repository.synced',
      targetType: 'repository',
      targetId: repository.id,
      after: { trigger: job.trigger, branches: stats.map(({ name, sha }) => ({ name, sha })) },
    })
  })
}
