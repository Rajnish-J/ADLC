// Pull requests of the linked repository. They live at GitHub: nothing of them is stored. The list is read with the
// connection of the organization, and everything that changes one is done as the person (ADR 0009).
import { z } from 'zod'
import { CiStateSchema, DeliveryProblemSchema } from './delivery.js'
import { BranchNameSchema, GitShaSchema } from './repositories.js'

export const PULL_REQUEST_TITLE_MAX = 256
export const PULL_REQUEST_BODY_MAX = 60_000
/** How many the list has. GitHub has the rest. */
export const PULL_REQUESTS_LISTED = 30

export const PullRequestNumberSchema = z.coerce.number().int().positive()

export const PullRequestSchema = z.object({
  number: z.int().positive(),
  title: z.string(),
  url: z.url(),
  draft: z.boolean(),
  /** The branch with the changes, as the repository or the fork calls it. */
  head: z.string(),
  /** The commit at the tip of that branch. */
  sha: GitShaSchema,
  /** The branch that it goes into. */
  base: z.string(),
  /** From another repository. Anybody can open one of these in a public repository. */
  isFork: z.boolean(),
  /** The GitHub account that opened it. */
  by: z.string().nullable(),
  updatedAt: z.iso.datetime(),
})
export type PullRequest = z.infer<typeof PullRequestSchema>

/** The answer of GET /projects/:key/repository/pull-requests. */
export const PullRequestListSchema = z.object({
  /** Why there is no list. */
  problem: DeliveryProblemSchema.nullable(),
  /** How the platform reads the repository. Null: like everybody, without an account. */
  connection: z.enum(['app_installation', 'pat']).nullable(),
  /** The open ones, the newest change first. */
  pullRequests: z.array(
    PullRequestSchema.extend({
      /** Of the newest run of each GitHub Actions workflow on that commit. Null when none ran, or nobody could ask. */
      checks: CiStateSchema.nullable(),
    }),
  ),
  /** True when GitHub has more open ones than are listed. */
  more: z.boolean(),
  /** Why the checks are missing. */
  checksProblem: DeliveryProblemSchema.nullable(),
  /** When GitHub was asked. */
  checkedAt: z.iso.datetime(),
})
export type PullRequestList = z.infer<typeof PullRequestListSchema>

/** The body of POST /projects/:key/repository/pull-requests. */
export const OpenPullRequestInputSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(PULL_REQUEST_TITLE_MAX),
    body: z.string().max(PULL_REQUEST_BODY_MAX).default(''),
    /** The branch with the changes. */
    head: BranchNameSchema,
    /** The branch that it goes into. */
    base: BranchNameSchema,
    draft: z.boolean().default(false),
  })
  .refine(({ head, base }) => head !== base, { path: ['base'], message: 'Choose two different branches.' })
export type OpenPullRequestInput = z.infer<typeof OpenPullRequestInputSchema>

/**
 * Whether GitHub would merge it now. `blocked`: a review or a check that the branch needs is missing. `unstable`: a check
 * that it does not need has not passed. `behind`: it first needs the newest commits of its target. `unknown`: GitHub has
 * not looked yet.
 */
export const MERGE_STATES = ['ready', 'conflicts', 'blocked', 'unstable', 'behind', 'draft', 'unknown'] as const
export const MergeStateSchema = z.enum(MERGE_STATES)
export type MergeState = z.infer<typeof MergeStateSchema>

/** The answer of GET /projects/:key/repository/pull-requests/:number, as GitHub has it at this moment. */
export const PullRequestDetailSchema = PullRequestSchema.extend({
  state: z.enum(['open', 'closed', 'merged']),
  merge: MergeStateSchema,
  commits: z.int().nonnegative(),
  files: z.int().nonnegative(),
  additions: z.int().nonnegative(),
  deletions: z.int().nonnegative(),
})
export type PullRequestDetail = z.infer<typeof PullRequestDetailSchema>

export const MERGE_METHODS = ['merge', 'squash', 'rebase'] as const
export const MergeMethodSchema = z.enum(MERGE_METHODS)
export type MergeMethod = z.infer<typeof MergeMethodSchema>

/** The body of POST /projects/:key/repository/pull-requests/:number/merge. */
export const MergePullRequestInputSchema = z.strictObject({
  method: MergeMethodSchema,
  /** The commit that the person saw. When the branch has another one now, nothing is merged. */
  sha: GitShaSchema,
})
export type MergePullRequestInput = z.infer<typeof MergePullRequestInputSchema>

/** The answer of the merge. */
export const MergedPullRequestSchema = z.object({
  number: z.int().positive(),
  /** The commit on the target branch. */
  sha: GitShaSchema,
  base: z.string(),
  url: z.url(),
})
export type MergedPullRequest = z.infer<typeof MergedPullRequestSchema>
