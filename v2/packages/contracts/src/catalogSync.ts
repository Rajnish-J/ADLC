// What VS Code sends to fill the catalog of a project that has no linked repository (#43). With one, the platform reads
// the files from GitHub itself.
import { z } from 'zod'
import { BranchNameSchema, REPO_MAX_FILE_BYTES, RepoPathSchema, RepoSyncStatsSchema } from './repositories.js'

export const MAX_CATALOG_FILES = 1_000

/** The database holds neither a null character nor half of a surrogate pair. */
const isStorable = (text: string) => !text.includes('\0') && !/[\ud800-\udfff]/u.test(text)

/** A file that defines an agent or a skill, such as .claude/agents/reviewer.md. */
export const CatalogFileSchema = z.strictObject({
  path: RepoPathSchema,
  content: z.string().max(REPO_MAX_FILE_BYTES).refine(isStorable, 'Not a text file.'),
})
export type CatalogFile = z.infer<typeof CatalogFileSchema>

/**
 * The body of POST /projects/:key/catalog/sync: every definition file of the folder. Repository entries of the project
 * that are not in these files are removed, except those a workflow uses.
 */
export const SyncCatalogInputSchema = z.strictObject({
  /** The branch the files are on. */
  branch: BranchNameSchema,
  files: z
    .array(CatalogFileSchema)
    .max(MAX_CATALOG_FILES)
    .refine((files) => new Set(files.map(({ path }) => path)).size === files.length, 'Name each file once.'),
})
export type SyncCatalogInput = z.infer<typeof SyncCatalogInputSchema>

/** The answer: what the files define, and what that changed. */
export const CatalogSyncResultSchema = RepoSyncStatsSchema.shape.catalog.unwrap()
export type CatalogSyncResult = z.infer<typeof CatalogSyncResultSchema>
