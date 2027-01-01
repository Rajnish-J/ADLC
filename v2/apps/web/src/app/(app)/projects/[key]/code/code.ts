// The code of a project, without React: its address, its branches and drafts, and the values of its forms.
import {
  BranchNameSchema,
  can,
  CommitConflictSchema,
  CommitInputSchema,
  CreateBranchInputSchema,
  GitShaSchema,
  LinkRepositoryInputSchema,
  RepoBranchSchema,
  RepoPathSchema,
  RepoSyncSchema,
  type Actor,
  type CommitInput,
  type CreateBranchInput,
  type GitConnection,
  type LinkRepositoryInput,
  type RepoDraftSummary,
  type RepoFileStatus,
} from '@adlc/contracts'
import { z } from 'zod'
import { errorsOf, queryOf, type FormResult } from '../../../../../lib/forms.ts'

// What the API lists

export const BranchSchema = RepoBranchSchema.pick({
  name: true,
  isDefault: true,
  remoteSha: true,
  commitMessage: true,
  committedAt: true,
  indexedAt: true,
  fileCount: true,
})
export type Branch = z.infer<typeof BranchSchema>

export const SyncSchema = RepoSyncSchema.pick({
  trigger: true,
  branch: true,
  status: true,
  error: true,
  createdAt: true,
  finishedAt: true,
})
export type Sync = z.infer<typeof SyncSchema>

// The address

export interface CodeLocation {
  /** The default branch when null. */
  branch: string | null
  path: string | null
  /** Whether the changes are shown instead of the file. */
  changes: boolean
  /** The lines to show. */
  lines: { start: number; end: number } | null
  /** The version of the file those lines are from. */
  seen: { blob: string; commit: string } | null
}

/** Such as 20-88, or 20. */
function linesOf(text: unknown): CodeLocation['lines'] {
  const [, start, end = start] = /^([1-9]\d{0,6})(?:-([1-9]\d{0,6}))?$/.exec(String(text)) ?? []
  return start && Number(start) <= Number(end) ? { start: Number(start), end: Number(end) } : null
}

/** What cannot be a branch or a file counts as not given. */
export function locationOf(params: Record<string, string | string[] | undefined>): CodeLocation {
  const path = RepoPathSchema.safeParse(params.path).data ?? null
  const seen = z.object({ blob: GitShaSchema, commit: GitShaSchema }).safeParse(params).data ?? null
  return {
    branch: BranchNameSchema.safeParse(params.branch).data ?? null,
    path,
    changes: path !== null && params.view === 'changes',
    lines: path === null ? null : linesOf(params.lines),
    seen: path === null ? null : seen,
  }
}

export const codeHref = (projectKey: string, { branch, path, changes, lines, seen }: Partial<CodeLocation>) =>
  `/projects/${projectKey}/code${queryOf({
    branch: branch ?? null,
    path: path ?? null,
    view: changes ? 'changes' : null,
    lines: lines ? linesText(lines) : null,
    blob: seen?.blob ?? null,
    commit: seen?.commit ?? null,
  })}`

export const linesText = ({ start, end }: NonNullable<CodeLocation['lines']>) =>
  start === end ? String(start) : `${start}-${end}`

/** A file on GitHub, as it was in one commit. */
export function gitHubHref(
  { owner, name }: { owner: string; name: string },
  commit: string,
  path: string,
  lines: CodeLocation['lines'],
): string {
  const at = lines ? `#L${lines.start}${lines.end === lines.start ? '' : `-L${lines.end}`}` : ''
  return `https://github.com/${owner}/${name}/blob/${commit}/${path.split('/').map(encodeURIComponent).join('/')}${at}`
}

/** The branch to show. Null when the one in the address is not there, or when there is none at all. */
export const branchToShow = (branches: readonly Branch[], asked: string | null, defaultBranch: string | null) =>
  asked === null
    ? (branches.find(({ name }) => name === defaultBranch) ??
      branches.find(({ isDefault }) => isDefault) ??
      branches[0] ??
      null)
    : (branches.find(({ name }) => name === asked) ?? null)

/** Why the files of a branch are not there, when its last sync failed. Syncs come newest first. */
export function loadFailure(syncs: readonly Sync[], branch: string): string | null {
  const last = syncs.find((sync) => sync.branch === branch)
  return last?.status === 'failed' ? (last.error ?? 'The files could not be loaded.') : null
}

/** The folders a path is in, from the outside in. */
export const foldersOf = (path: string): string[] =>
  path
    .split('/')
    .slice(0, -1)
    .map((_, i, parts) => parts.slice(0, i + 1).join('/'))

// Permissions

export interface CodeControls {
  /** Drafts, commits, branches and syncs. */
  edit: boolean
  /** Linking and unlinking. */
  manage: boolean
  openPull: boolean
  mergePull: boolean
}
export const controlsOf = (actor: Actor): CodeControls => ({
  edit: can(actor, 'code.edit'),
  manage: can(actor, 'repo.manage'),
  openPull: can(actor, 'pull_request.open'),
  mergePull: can(actor, 'pull_request.merge'),
})

// Files and edits

const NOT_SHOWN: Record<Exclude<RepoFileStatus, 'stored'>, string> = {
  binary: 'This is a binary file.',
  too_large: 'This file is larger than 1 MiB.',
  non_utf8: 'This file is not UTF-8 text.',
  secret: 'This file may hold secrets, so its content is not kept.',
  submodule: 'This is a submodule: a link to another repository.',
  symlink: 'This is a symbolic link.',
}
/** Why the text of a file cannot be shown. Null when it can. */
export const reasonNotShown = (status: RepoFileStatus | null): string | null =>
  status === null || status === 'stored' ? null : NOT_SHOWN[status]

/** What someone has typed in a file. It lasts until the page is left. */
export interface Edit {
  /** The version of the file it started from. */
  baseBlobSha: string
  text: string
  /** The text that is safe: as saved in the draft, or as in the file. */
  savedText: string
}
export type Edits = Record<string, Edit>

/** Names a file of a branch. No branch name can hold a colon. */
export const editKey = (branch: string, path: string) => `${branch}:${path}`
export const isDirty = (edit: Edit | undefined): boolean => edit !== undefined && edit.text !== edit.savedText
export const hasUnsaved = (edits: Edits): boolean => Object.values(edits).some(isDirty)

/** The edits without those of some files of a branch, except for what is not saved yet. */
export const withoutSaved = (edits: Edits, branch: string, paths: readonly string[]): Edits => {
  const gone = new Set(paths.map((path) => editKey(branch, path)))
  return Object.fromEntries(Object.entries(edits).filter(([key, edit]) => !gone.has(key) || isDirty(edit)))
}

/** Why a draft cannot be committed now. Null when it can. */
export function commitBlock(draft: RepoDraftSummary, edits: Edits): string | null {
  if (draft.conflictBlobSha !== null) return 'Changed on the branch since you started. Open it to decide.'
  if (isDirty(edits[editKey(draft.branch, draft.path)])) return 'Has changes that are not saved yet.'
  return null
}

// Forms

export interface CommitValues {
  message: string
  paths: string[]
}
export function toCommitInput(branch: string, values: CommitValues): FormResult<CommitValues, CommitInput> {
  const { data, error } = CommitInputSchema.safeParse({ branch, ...values })
  if (data) return { input: data }
  return {
    errors: errorsOf(error.issues, {
      message: 'Write a message of up to 2,000 characters.',
      paths: 'Pick between 1 and 50 files.',
    }),
  }
}

/** The files of a `commit_conflict` answer. */
export const conflictPaths = (details: unknown): string[] =>
  CommitConflictSchema.array()
    .safeParse(details)
    .data?.map(({ path }) => path) ?? []

/** Whether a commit that failed may be on GitHub all the same. Not when the server lacks a setting: it never asked. */
export const mayBeCommitted = ({ refused, code }: { refused: boolean; code: string | null }): boolean =>
  !refused && !code?.endsWith('_not_configured')

export interface BranchValues {
  name: string
}
export function toBranchInput(from: string, { name }: BranchValues): FormResult<BranchValues, CreateBranchInput> {
  const { data, error } = CreateBranchInputSchema.safeParse({ name, from })
  return data
    ? { input: data }
    : {
        errors: errorsOf(error.issues, { name: 'Use a valid branch name, such as fix/login. Spaces are not allowed.' }),
      }
}

export interface LinkValues {
  url: string
  defaultBranch: string
  /** The API picks one when null. */
  connectionId: string | null
}
export function toLinkInput(values: LinkValues): FormResult<LinkValues, LinkRepositoryInput> {
  const { url, defaultBranch, connectionId } = values
  const { data, error } = LinkRepositoryInputSchema.safeParse({
    url,
    ...(defaultBranch.trim() && { defaultBranch }),
    ...(connectionId && { connectionId }),
  })
  if (data) return { input: data }
  return {
    errors: errorsOf(error.issues, {
      url: 'Give an address such as https://github.com/octocat/hello-world.',
      defaultBranch: 'Use a valid branch name, or leave it empty.',
      connectionId: 'Pick a connection from the list.',
    }),
  }
}

/** The connections that work now. */
export const usableConnections = (connections: readonly GitConnection[], now: number): GitConnection[] =>
  connections.filter(
    ({ revokedAt, expiresAt }) => revokedAt === null && (expiresAt === null || Date.parse(expiresAt) > now),
  )
