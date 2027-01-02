// The GitHub repository of a project, as the platform mirrors it: its branches, the files of the branches someone
// opened, the drafts people edit, and the syncs that keep it up to date. GitHub is the only provider.
import { z } from 'zod'

export const GIT_PROVIDERS = ['github'] as const
export const GitProviderSchema = z.enum(GIT_PROVIDERS)
export type GitProvider = z.infer<typeof GitProviderSchema>

/** The repository as a whole: waiting for its first sync, syncing, usable, or the last sync failed. */
export const REPO_STATUSES = ['queued', 'syncing', 'ready', 'failed'] as const
export const RepoStatusSchema = z.enum(REPO_STATUSES)
export type RepoStatus = z.infer<typeof RepoStatusSchema>

export const REPO_SYNC_STATUSES = ['queued', 'running', 'succeeded', 'failed'] as const
export const RepoSyncStatusSchema = z.enum(REPO_SYNC_STATUSES)
export type RepoSyncStatus = z.infer<typeof RepoSyncStatusSchema>

/** Why a sync ran: the repository was linked, someone asked, a branch was opened, a commit, or the API started. */
export const REPO_SYNC_TRIGGERS = ['link', 'manual', 'branch', 'commit', 'startup'] as const
export const RepoSyncTriggerSchema = z.enum(REPO_SYNC_TRIGGERS)
export type RepoSyncTrigger = z.infer<typeof RepoSyncTriggerSchema>

export const REPO_ENTRY_TYPES = ['file', 'dir'] as const
export const RepoEntryTypeSchema = z.enum(REPO_ENTRY_TYPES)
export type RepoEntryType = z.infer<typeof RepoEntryTypeSchema>

/**
 * What the platform holds for a file. Only `stored` files have their text in the database. The others are listed with
 * their size, so the tree is complete, but their content is never stored.
 */
export const REPO_FILE_STATUSES = [
  'stored',
  'binary',
  'too_large',
  'non_utf8',
  'secret',
  'submodule',
  'symlink',
] as const
export const RepoFileStatusSchema = z.enum(REPO_FILE_STATUSES)
export type RepoFileStatus = z.infer<typeof RepoFileStatusSchema>

/** A text file larger than this is listed but not stored. */
export const REPO_MAX_FILE_BYTES = 1024 * 1024

/** A branch with more files than this, after .gitignore, is not mirrored. */
export const REPO_MAX_FILES = 50_000

/** A git object id: SHA-1 (40 characters) or SHA-256 (64). */
export const GitShaSchema = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/, 'Not a git object id.')

/** A GitHub user or organization name. */
export const GitHubOwnerSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/, 'Not a GitHub owner.')

/** Follows the rules of `git check-ref-format --branch`, without the rare ones. */
export const BranchNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(250)
  .refine(
    (name) =>
      ![...name].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f) &&
      !/[\s~^:?*[\\]/.test(name) &&
      !/^[-/.]|[/.]$|\.\.|\/\/|@\{|\/\.|\.lock$|\.lock\//.test(name) &&
      name !== '@',
    'Not a valid branch name.',
  )

/** A path inside the repository, such as src/index.ts: no leading slash, no `.` or `..` parts. */
export const RepoPathSchema = z
  .string()
  .min(1)
  .max(1_000)
  .refine(
    (path) => !path.includes('\\') && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..'),
    'Not a valid file path.',
  )

const GITHUB_REPO_URL = /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[\w.-]{1,100}?(?:\.git)?\/?$/

/** The web or clone address of a GitHub repository, for example https://github.com/octocat/hello-world. */
export const GitHubRepoUrlSchema = z
  .string()
  .trim()
  .max(500)
  .regex(GITHUB_REPO_URL, 'Only https://github.com/<owner>/<repository> addresses are supported.')

// Git connections (docs/research/github-auth-and-token-strategy.md, #49)

/**
 * How the platform reaches the repositories of one GitHub owner: an installation of the platform's GitHub App, whose
 * tokens are minted when needed and never stored, or a fine-grained personal access token, stored encrypted, for
 * development and for owners who will not install the app.
 */
export const GIT_CONNECTION_KINDS = ['app_installation', 'pat'] as const
export const GitConnectionKindSchema = z.enum(GIT_CONNECTION_KINDS)
export type GitConnectionKind = z.infer<typeof GitConnectionKindSchema>

/** The kind of GitHub account a connection reaches. */
export const GITHUB_ACCOUNT_TYPES = ['user', 'organization'] as const
export const GitHubAccountTypeSchema = z.enum(GITHUB_ACCOUNT_TYPES)
export type GitHubAccountType = z.infer<typeof GitHubAccountTypeSchema>

/** Whether the owner gave an installation every repository or only the ones they picked. */
export const GITHUB_REPOSITORY_SELECTIONS = ['all', 'selected'] as const
export const GitHubRepositorySelectionSchema = z.enum(GITHUB_REPOSITORY_SELECTIONS)
export type GitHubRepositorySelection = z.infer<typeof GitHubRepositorySelectionSchema>

/** A GitHub App installation id. */
export const GitHubInstallationIdSchema = z.int().positive()

/** How an organization reaches one GitHub owner. A token is never sent back, not even encrypted. */
export const GitConnectionSchema = z.object({
  id: z.uuid(),
  orgId: z.uuid(),
  provider: GitProviderSchema,
  kind: GitConnectionKindSchema,
  /** The GitHub user or organization whose repositories the connection reaches. */
  owner: z.string(),
  name: z.string(),
  /** Set for an installation. Null for a token. */
  accountType: GitHubAccountTypeSchema.nullable(),
  /** Set for an installation. Null for a token. */
  installationId: GitHubInstallationIdSchema.nullable(),
  /** Set for an installation. Null for a token. */
  repositorySelection: GitHubRepositorySelectionSchema.nullable(),
  /** The last characters of a token, so that people can recognize it. Null for an installation. */
  credentialHint: z.string().max(4).nullable(),
  /** The GitHub account that installed the app or owns the token. */
  account: z.string().nullable(),
  /** When a token stops working. Null for an installation, or a token that does not expire. */
  expiresAt: z.iso.datetime().nullable(),
  verifiedAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
  /** Set when GitHub stopped accepting it: the app was uninstalled or the token was deleted. */
  revokedAt: z.iso.datetime().nullable(),
  createdById: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type GitConnection = z.infer<typeof GitConnectionSchema>

const connectionName = z.string().trim().min(1).max(100)

export const CreateGitConnectionInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('app_installation'),
    /** From the GitHub App setup redirect. The API reads the owner and repository selection from GitHub. */
    installationId: GitHubInstallationIdSchema,
    /** The owner's name when left out. */
    name: connectionName.optional(),
  }),
  z.strictObject({
    kind: z.literal('pat'),
    name: connectionName,
    /** A fine-grained token reaches the repositories of one owner. */
    owner: GitHubOwnerSchema,
    /** Write-only. The API checks it with GitHub, then stores it encrypted. */
    token: z.string().trim().min(8).max(1_000),
  }),
])
export type CreateGitConnectionInput = z.input<typeof CreateGitConnectionInputSchema>

/**
 * How the platform acts as a person on GitHub: as the GitHub App that they let, or with a fine-grained personal access
 * token of theirs.
 */
export const GITHUB_ACCESS_KINDS = ['app', 'pat'] as const
export const GitHubAccessKindSchema = z.enum(GITHUB_ACCESS_KINDS)

/** Where a person makes such a token, and what it must be allowed to do in the repositories. */
export const GITHUB_TOKEN_PAGE = 'https://github.com/settings/personal-access-tokens/new'
export const GITHUB_TOKEN_RIGHTS = 'Contents: read and write, Pull requests: read and write'

/**
 * The connection of a person to GitHub, which commits and branches need (#41). A person has one. What signs in there is
 * stored encrypted and never sent back.
 */
export const GitHubAuthorizationSchema = z.object({
  userId: z.uuid(),
  /** The id GitHub gives the account. It matches the GitHub identity the user signs in with. */
  githubAccountId: z.string(),
  kind: GitHubAccessKindSchema,
  /** The name of the account. Null for connections from before it was kept. */
  login: z.string().nullable(),
  /** The last characters of a token of the person. */
  hint: z.string().nullable(),
  /** After this the person has to connect again. Null for a token without an end. */
  expiresAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type GitHubAuthorization = z.infer<typeof GitHubAuthorizationSchema>

/** The body of PUT /me/github-authorization/token. Write-only. */
export const SaveGitHubTokenInputSchema = z.strictObject({
  // Classic tokens reach everything their owner can, so they are not taken (ADR 0009).
  token: z
    .string()
    .trim()
    .max(1_000)
    .regex(/^github_pat_\w{10,}$/),
})
export type SaveGitHubTokenInput = z.infer<typeof SaveGitHubTokenInputSchema>

// Repositories

export const ProjectRepositorySchema = z.object({
  id: z.uuid(),
  /** A project has at most one repository. */
  projectId: z.uuid(),
  provider: GitProviderSchema,
  owner: z.string(),
  /** The repository name, for example hello-world. */
  name: z.string(),
  /** Null until the first sync reads the default branch of GitHub. */
  defaultBranch: z.string().nullable(),
  /** True when an owner picked the default branch; false when it follows GitHub. */
  defaultBranchPinned: z.boolean(),
  /** The connection the repository uses. Null: a working connection for its owner, an installation first. */
  connectionId: z.uuid().nullable(),
  status: RepoStatusSchema,
  lastSyncedAt: z.iso.datetime().nullable(),
  lastError: z.string().nullable(),
  createdById: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type ProjectRepository = z.infer<typeof ProjectRepositorySchema>

export const LinkRepositoryInputSchema = z.strictObject({
  url: GitHubRepoUrlSchema,
  /** The default branch of GitHub when left out. */
  defaultBranch: BranchNameSchema.optional(),
  connectionId: z.uuid().optional(),
})
export type LinkRepositoryInput = z.input<typeof LinkRepositoryInputSchema>

export const RepoBranchSchema = z.object({
  id: z.uuid(),
  repositoryId: z.uuid(),
  name: z.string(),
  /** The tip of the branch on GitHub at the last sync. */
  remoteSha: GitShaSchema,
  /** The commit whose files the platform holds. Null until someone opens the branch. */
  indexedSha: GitShaSchema.nullable(),
  indexedAt: z.iso.datetime().nullable(),
  isDefault: z.boolean(),
  commitMessage: z.string().nullable(),
  commitAuthor: z.string().nullable(),
  committedAt: z.iso.datetime().nullable(),
  fileCount: z.int().nonnegative(),
  /** Files left out because of .gitignore. */
  ignoredCount: z.int().nonnegative(),
})
export type RepoBranch = z.infer<typeof RepoBranchSchema>

/** The text of a stored file. Branches that hold the same file share one blob. */
export const RepoBlobSchema = z.object({
  repositoryId: z.uuid(),
  sha: GitShaSchema,
  size: z.int().nonnegative(),
  content: z.string(),
  createdAt: z.iso.datetime(),
})
export type RepoBlob = z.infer<typeof RepoBlobSchema>

/** A file or folder of an indexed branch. */
export const RepoFileSchema = z.object({
  branchId: z.uuid(),
  path: z.string(),
  /** The folder it is in. Empty for the root. */
  dir: z.string(),
  name: z.string(),
  type: RepoEntryTypeSchema,
  /** The git mode, for example 100644. Folders have 040000. */
  mode: z.string(),
  /** Null for a folder. */
  blobSha: GitShaSchema.nullable(),
  size: z.int().nonnegative(),
  /** Null for a folder. */
  status: RepoFileStatusSchema.nullable(),
})
export type RepoFile = z.infer<typeof RepoFileSchema>

/** One person's edit of one file on one branch, kept until they commit or discard it. Only its author sees it. */
export const RepoFileDraftSchema = z.object({
  id: z.uuid(),
  repositoryId: z.uuid(),
  branch: z.string(),
  path: z.string(),
  userId: z.uuid(),
  /** The blob the edit started from. */
  baseBlobSha: GitShaSchema,
  content: z.string(),
  /** Set when the file on the branch has moved on to this blob since the edit started. A commit is then refused. */
  conflictBlobSha: GitShaSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type RepoFileDraft = z.infer<typeof RepoFileDraftSchema>

/** The size of the text in UTF-8, as git stores it. */
function byteLength(text: string): number {
  let bytes = 0
  for (const char of text) {
    const code = char.codePointAt(0)!
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }
  return bytes
}

export const SaveDraftInputSchema = z.strictObject({
  branch: BranchNameSchema,
  path: RepoPathSchema,
  baseBlobSha: GitShaSchema,
  content: z.string().refine((text) => byteLength(text) <= REPO_MAX_FILE_BYTES, {
    message: `A file can hold at most ${REPO_MAX_FILE_BYTES} bytes.`,
  }),
})
export type SaveDraftInput = z.infer<typeof SaveDraftInputSchema>

// Commits and branches

export const MAX_COMMIT_PATHS = 50

/** The body of POST /projects/:key/repository/commits: the caller's drafts of these files, as one commit. */
export const CommitInputSchema = z.strictObject({
  branch: BranchNameSchema,
  message: z.string().trim().min(1).max(2_000),
  paths: z
    .array(RepoPathSchema)
    .min(1)
    .max(MAX_COMMIT_PATHS)
    .refine((paths) => new Set(paths).size === paths.length, 'Name each file once.'),
})
export type CommitInput = z.infer<typeof CommitInputSchema>

export const CommitResultSchema = z.object({
  sha: GitShaSchema,
  branch: z.string(),
  paths: z.array(z.string()),
  /** The commit on GitHub. */
  webUrl: z.url(),
})
export type CommitResult = z.infer<typeof CommitResultSchema>

/** One file of a `commit_conflict` answer, in its `details`. */
export const CommitConflictSchema = z.object({
  path: z.string(),
  baseBlobSha: GitShaSchema,
  /** What the branch has now. Null when the file is gone. */
  currentBlobSha: GitShaSchema.nullable(),
})
export type CommitConflict = z.infer<typeof CommitConflictSchema>

/** The body of POST /projects/:key/repository/branches. */
export const CreateBranchInputSchema = z.strictObject({
  name: BranchNameSchema,
  from: BranchNameSchema,
})
export type CreateBranchInput = z.infer<typeof CreateBranchInputSchema>

// Syncs

const count = z.int().nonnegative()

export const RepoBranchSyncStatsSchema = z.object({
  name: z.string(),
  sha: GitShaSchema,
  files: count,
  stored: count,
  added: count,
  changed: count,
  removed: count,
  ignored: count,
  /** Files listed but not stored, by reason. */
  notStored: z.partialRecord(RepoFileStatusSchema.exclude(['stored']), count),
})
export type RepoBranchSyncStats = z.infer<typeof RepoBranchSyncStatsSchema>

export const RepoSyncStatsSchema = z.object({
  branches: z.array(RepoBranchSyncStatsSchema),
  /** Agents and skills imported from the default branch. Null when it did not change. */
  catalog: z.object({ agents: count, skills: count, added: count, updated: count, removed: count }).nullable(),
})
export type RepoSyncStats = z.infer<typeof RepoSyncStatsSchema>

export const RepoSyncSchema = z.object({
  id: z.uuid(),
  repositoryId: z.uuid(),
  trigger: RepoSyncTriggerSchema,
  /** The one branch the sync is for. Null for a full sync. */
  branch: z.string().nullable(),
  status: RepoSyncStatusSchema,
  requestedById: z.uuid().nullable(),
  stats: RepoSyncStatsSchema.nullable(),
  error: z.string().nullable(),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
})
export type RepoSync = z.infer<typeof RepoSyncSchema>

// The repository endpoints (#26)

/** A linked repository in the list across projects. */
export const LinkedRepositorySchema = ProjectRepositorySchema.extend({ projectKey: z.string() })
export type LinkedRepository = z.infer<typeof LinkedRepositorySchema>

/** Which branch a request is about. It travels in the query, because a branch name can hold slashes. */
export const RepoBranchQuerySchema = z.strictObject({ branch: BranchNameSchema })

/** One folder of a branch. The root when `path` is left out. */
export const RepoFolderQuerySchema = z.strictObject({
  branch: BranchNameSchema,
  path: z.union([z.literal(''), RepoPathSchema]).default(''),
})
export type RepoFolderQuery = z.output<typeof RepoFolderQuerySchema>

/** One file of a branch. */
export const RepoFileQuerySchema = z.strictObject({ branch: BranchNameSchema, path: RepoPathSchema })
export type RepoFileQuery = z.infer<typeof RepoFileQuerySchema>

/** The drafts of one branch, or of every branch when left out. */
export const RepoDraftListQuerySchema = z.strictObject({ branch: BranchNameSchema.optional() })

/** A file or folder in the listing of a folder. */
export const RepoTreeEntrySchema = RepoFileSchema.omit({ branchId: true })
export type RepoTreeEntry = z.infer<typeof RepoTreeEntrySchema>

/** A file of a branch with its text. */
export const RepoFileContentSchema = RepoTreeEntrySchema.extend({
  branch: z.string(),
  /** Null when the platform does not store the text; `status` says why. */
  content: z.string().nullable(),
})
export type RepoFileContent = z.infer<typeof RepoFileContentSchema>

/** A draft in a list, without its text. */
export const RepoDraftSummarySchema = RepoFileDraftSchema.omit({ content: true })
export type RepoDraftSummary = z.infer<typeof RepoDraftSummarySchema>

/** What a person reviews before committing: the texts to compare. The client shows the differences. */
export const RepoDraftDiffSchema = z.object({
  draft: RepoFileDraftSchema,
  /** The text the edit started from. */
  base: z.string(),
  /** The text on the branch now, when it conflicts with the draft. Null without a conflict, or when the file is gone. */
  current: z.string().nullable(),
})
export type RepoDraftDiff = z.infer<typeof RepoDraftDiffSchema>
