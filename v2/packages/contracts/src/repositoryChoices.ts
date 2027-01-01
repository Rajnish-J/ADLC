// What the dialog that links a repository offers: the repositories of the connected GitHub owners that the person can
// reach as well. Somebody who cannot open a repository at GitHub does not learn its name here.
import { z } from 'zod'
import { DeliveryProblemSchema } from './delivery.js'
import { GitHubOwnerSchema } from './repositories.js'

/** How many a page of the list has. */
export const REPOSITORY_CHOICES_PAGE = 30
/** How many branches are offered. Any other can be typed. */
export const BRANCH_CHOICES = 100

export const RepositoryChoicesQuerySchema = z.strictObject({
  /** A part of the name. */
  search: z.string().trim().max(200).default(''),
  page: z.coerce.number().int().min(1).max(1000).default(1),
})

export const RepositoryChoiceSchema = z.object({
  owner: z.string(),
  name: z.string(),
  private: z.boolean(),
  defaultBranch: z.string(),
  /** The last push. Null when there was none. */
  changedAt: z.iso.datetime().nullable(),
  /** The connection that reaches it. */
  connectionId: z.uuid(),
})
export type RepositoryChoice = z.infer<typeof RepositoryChoiceSchema>

/** One connection of the organization, and what stands in the way of its repositories. */
export const RepositorySourceSchema = z.object({
  owner: z.string(),
  kind: z.enum(['app_installation', 'pat']),
  /** `person`: their GitHub account reaches nothing of this owner that the connection reaches. */
  problem: z.union([z.literal('person'), DeliveryProblemSchema]).nullable(),
  /** True when the connection may not reach everything of the owner, or the person cannot see all that it reaches. */
  partial: z.boolean(),
  /** Where the owner gives the GitHub App more repositories. Null for a token. */
  manageUrl: z.url().nullable(),
})
export type RepositorySource = z.infer<typeof RepositorySourceSchema>

/** The answer of GET /projects/:key/repository/choices. */
export const RepositoryChoicesSchema = z.object({
  /** The last change first. */
  repositories: z.array(RepositoryChoiceSchema),
  /** How many match the search, on all pages. */
  total: z.int().nonnegative(),
  /** True when GitHub has more than the platform asks for. */
  cut: z.boolean(),
  /** Empty when the organization has no connection that works. */
  sources: z.array(RepositorySourceSchema),
})
export type RepositoryChoices = z.infer<typeof RepositoryChoicesSchema>

export const BranchChoicesQuerySchema = z.strictObject({
  owner: GitHubOwnerSchema,
  name: z.string().trim().min(1).max(100),
})
/** The answer of GET /projects/:key/repository/choices/branches. */
export const BranchChoicesSchema = z.object({ names: z.array(z.string()), more: z.boolean() })
export type BranchChoices = z.infer<typeof BranchChoicesSchema>

/** What GET /projects/:key/repository/archive takes. With `check`, it only says whether the download would work. */
export const RepositoryArchiveQuerySchema = z.strictObject({
  branch: z.string().min(1).max(255),
  check: z.enum(['true', 'false']).default('false'),
})
