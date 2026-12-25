// The mirrored code of a project: folders, files and each person's drafts. Every member reads the code; editing needs
// `code.edit`. A draft belongs to its author, and nobody else sees it. Committing it comes with #41.
import {
  RepoDraftSummarySchema,
  SaveDraftInputSchema,
  type Me,
  type RepoDraftDiff,
  type RepoDraftSummary,
  type RepoFileContent,
  type RepoFileDraft,
  type RepoFileQuery,
  type RepoFolderQuery,
  type RepoTreeEntry,
} from '@adlc/contracts'
import { and, asc, desc, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { repoBlobs, repoBranches, repoFileDrafts, repoFiles } from '../db/schema.js'
import { HttpError, notFound, parse } from '../errors.js'
import { auditEntry, type Caller, type Transaction } from '../projects/service.js'
import { requireRepository } from './link.js'
import { NO_BLOB_SHA } from './sync.js'

type DraftRow = typeof repoFileDrafts.$inferSelect

const presentDraft = (row: DraftRow): RepoFileDraft => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
})

const entryColumns = {
  path: repoFiles.path,
  dir: repoFiles.dir,
  name: repoFiles.name,
  type: repoFiles.type,
  mode: repoFiles.mode,
  blobSha: repoFiles.blobSha,
  size: repoFiles.size,
  status: repoFiles.status,
}

async function openRepository(db: Pick<Db, 'select'>, me: Me, key: string) {
  const access = await loadProjectAccess(db, me, key)
  return { access, repository: await requireRepository(db, access) }
}

/** A branch whose files the platform holds. With `lock`, a sync cannot change them until the transaction ends. */
async function requireBranch(db: Pick<Db, 'select'>, repositoryId: string, name: string, { lock = false } = {}) {
  const query = db
    .select({ id: repoBranches.id, indexedSha: repoBranches.indexedSha })
    .from(repoBranches)
    .where(and(eq(repoBranches.repositoryId, repositoryId), eq(repoBranches.name, name)))
  const [branch] = await (lock ? query.for('update') : query)
  if (!branch) throw new HttpError(404, 'branch_not_found', 'There is no such branch.')
  if (!branch.indexedSha) {
    throw new HttpError(409, 'branch_not_indexed', 'The files of this branch are not loaded yet.')
  }
  return branch
}

async function findEntry(db: Pick<Db, 'select'>, branchId: string, path: string): Promise<RepoTreeEntry | null> {
  const [entry] = await db
    .select(entryColumns)
    .from(repoFiles)
    .where(and(eq(repoFiles.branchId, branchId), eq(repoFiles.path, path)))
  return entry ?? null
}

async function blobText(db: Pick<Db, 'select'>, repositoryId: string, sha: string): Promise<string | null> {
  const [blob] = await db
    .select({ content: repoBlobs.content })
    .from(repoBlobs)
    .where(and(eq(repoBlobs.repositoryId, repositoryId), eq(repoBlobs.sha, sha)))
  return blob?.content ?? null
}

/** The folders and files directly in a folder, folders first. */
export async function listFolder(db: Db, me: Me, key: string, query: RepoFolderQuery): Promise<RepoTreeEntry[]> {
  const { repository } = await openRepository(db, me, key)
  const branch = await requireBranch(db, repository.id, query.branch)
  const entries = await db
    .select(entryColumns)
    .from(repoFiles)
    .where(and(eq(repoFiles.branchId, branch.id), eq(repoFiles.dir, query.path)))
    .orderBy(desc(repoFiles.type), asc(repoFiles.name))
  // Git has no empty folders, so only the root can be empty.
  if (entries.length === 0 && query.path !== '') throw notFound('There is no such folder.')
  return entries
}

export async function readFile(db: Db, me: Me, key: string, query: RepoFileQuery): Promise<RepoFileContent> {
  const { repository } = await openRepository(db, me, key)
  const branch = await requireBranch(db, repository.id, query.branch)
  const entry = await findEntry(db, branch.id, query.path)
  if (entry?.type !== 'file') throw notFound('There is no such file.')
  const content = entry.status === 'stored' ? await blobText(db, repository.id, entry.blobSha!) : null
  return { ...entry, branch: query.branch, content }
}

const ownDraft = (repositoryId: string, me: Me, { branch, path }: RepoFileQuery) =>
  and(
    eq(repoFileDrafts.repositoryId, repositoryId),
    eq(repoFileDrafts.userId, me.user.id),
    eq(repoFileDrafts.branch, branch),
    eq(repoFileDrafts.path, path),
  )

async function requireDraft(db: Pick<Db, 'select'>, repositoryId: string, me: Me, query: RepoFileQuery) {
  const [draft] = await db
    .select()
    .from(repoFileDrafts)
    .where(ownDraft(repositoryId, me, query))
  if (!draft) throw notFound('There is no such draft.')
  return draft
}

/** The caller's drafts, without their text. */
export async function listDrafts(db: Db, me: Me, key: string, branch?: string): Promise<RepoDraftSummary[]> {
  const { repository } = await openRepository(db, me, key)
  const rows = await db
    .select()
    .from(repoFileDrafts)
    .where(
      and(
        eq(repoFileDrafts.repositoryId, repository.id),
        eq(repoFileDrafts.userId, me.user.id),
        branch ? eq(repoFileDrafts.branch, branch) : undefined,
      ),
    )
    .orderBy(asc(repoFileDrafts.branch), asc(repoFileDrafts.path))
  // The schema drops the text.
  return rows.map((row) => RepoDraftSummarySchema.parse(presentDraft(row)))
}

/** The texts to compare when a draft is reviewed. */
export async function reviewDraft(db: Db, me: Me, key: string, query: RepoFileQuery): Promise<RepoDraftDiff> {
  const { repository } = await openRepository(db, me, key)
  const draft = await requireDraft(db, repository.id, me, query)
  const base = await blobText(db, repository.id, draft.baseBlobSha)
  if (base === null) throw staleBase()
  const moved = draft.conflictBlobSha
  const current = moved && moved !== NO_BLOB_SHA ? await blobText(db, repository.id, moved) : null
  return { draft: presentDraft(draft), base, current }
}

const staleBase = () =>
  new HttpError(409, 'stale_base', 'The version this edit started from is gone. Open the file again.')

/**
 * Saves the caller's edit of a file. When the file on the branch is no longer the one the edit started from, the draft
 * is kept and flagged with what is there now; nothing is overwritten.
 */
export async function saveDraft(db: Db, caller: Caller, key: string, data: unknown): Promise<RepoFileDraft> {
  const input = parse(SaveDraftInputSchema, data, 'Give the branch, the file, its base version and the new text.')
  // Postgres cannot hold a NUL byte, and a text file has none.
  if (input.content.includes('\0')) throw new HttpError(400, 'invalid_request', 'A text file cannot hold NUL bytes.')
  const { me } = caller
  return db.transaction(async (tx) => {
    const { access, repository } = await openRepository(tx, me, key)
    assertCan(access.actor, 'code.edit')
    const branch = await requireBranch(tx, repository.id, input.branch, { lock: true })
    const entry = await findEntry(tx, branch.id, input.path)
    if (entry && (entry.type !== 'file' || entry.status !== 'stored')) {
      throw new HttpError(409, 'file_not_editable', 'Only a text file can be edited.')
    }
    // A file that is gone can only be saved by someone who was already editing it.
    if (!entry) await requireDraft(tx, repository.id, me, input)
    if ((await blobText(tx, repository.id, input.baseBlobSha)) === null) throw staleBase()

    const current = entry?.blobSha ?? NO_BLOB_SHA
    const conflictBlobSha = current === input.baseBlobSha ? null : current
    const { branch: branchName, path, baseBlobSha, content } = input
    const [row] = await tx
      .insert(repoFileDrafts)
      .values({
        repositoryId: repository.id,
        userId: me.user.id,
        branch: branchName,
        path,
        baseBlobSha,
        content,
        conflictBlobSha,
      })
      .onConflictDoUpdate({
        target: [repoFileDrafts.repositoryId, repoFileDrafts.branch, repoFileDrafts.path, repoFileDrafts.userId],
        set: { baseBlobSha, content, conflictBlobSha, updatedAt: new Date() },
      })
      .returning()
    await recordDraft(tx, caller, access.project, row!, 'repository.draft_saved', {
      after: { branch: branchName, path, conflict: conflictBlobSha !== null },
    })
    return presentDraft(row!)
  })
}

export async function discardDraft(db: Db, caller: Caller, key: string, query: RepoFileQuery): Promise<void> {
  await db.transaction(async (tx) => {
    const { access, repository } = await openRepository(tx, caller.me, key)
    assertCan(access.actor, 'code.edit')
    const [row] = await tx
      .delete(repoFileDrafts)
      .where(ownDraft(repository.id, caller.me, query))
      .returning()
    if (!row) throw notFound('There is no such draft.')
    await recordDraft(tx, caller, access.project, row, 'repository.draft_discarded', { before: { ...query } })
  })
}

/** The audit log keeps the branch and path of a draft, never its text. */
const recordDraft = (
  tx: Transaction,
  caller: Caller,
  project: Parameters<typeof auditEntry>[1],
  row: DraftRow,
  action: string,
  change: { before?: Record<string, unknown>; after?: Record<string, unknown> },
) =>
  recordAudit(tx, auditEntry(caller, project, { action, targetType: 'repository_draft', targetId: row.id, ...change }))
