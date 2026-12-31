// The code index of a repository, and the context packages made from it: the few pieces of code and knowledge that
// matter for a task, each with the reason why it is there. How code is read and searched was measured in
// docs/research/163-code-parsing-and-retrieval.md.
import { z } from 'zod'
import { BranchNameSchema, GitShaSchema, RepoPathSchema } from './repositories.js'

// The index.

/** What is known about a language. Files in others are found by their words and by meaning only. */
export const CODE_LANGUAGES = ['typescript', 'javascript', 'python', 'sql'] as const
export const CodeLanguageSchema = z.enum(CODE_LANGUAGES)
export type CodeLanguage = z.infer<typeof CodeLanguageSchema>

export const CODE_SYMBOL_KINDS = ['function', 'class', 'method', 'constant', 'type', 'component', 'table'] as const
export const CodeSymbolKindSchema = z.enum(CODE_SYMBOL_KINDS)
export type CodeSymbolKind = z.infer<typeof CodeSymbolKindSchema>

/**
 * How two places are related, read from left to right: `a` imports `b`, a test tests its subject, a route leads to its
 * handler, code uses a table, and two files often changed in the same commit.
 */
export const CODE_EDGE_KINDS = ['imports', 'calls', 'tests', 'routes_to', 'uses_table', 'changes_with'] as const
export const CodeEdgeKindSchema = z.enum(CODE_EDGE_KINDS)
export type CodeEdgeKind = z.infer<typeof CodeEdgeKindSchema>

/** `likely` is a guess with a good reason, such as a method whose class is only known from the imports. */
export const CODE_CERTAINTIES = ['certain', 'likely'] as const
export const CodeCertaintySchema = z.enum(CODE_CERTAINTIES)
export type CodeCertainty = z.infer<typeof CodeCertaintySchema>

/** Larger files are found by their words, but not read as code. */
export const CODE_PARSE_MAX_BYTES = 256 * 1024

/** Why a file is not in the index as it should be. */
export const CODE_PROBLEMS = ['too_large', 'syntax_error', 'failed'] as const
export const CodeProblemSchema = z.object({ path: RepoPathSchema, problem: z.enum(CODE_PROBLEMS) })
export type CodeProblem = z.infer<typeof CodeProblemSchema>
/** How many problems a job keeps. Its counts have all of them. */
export const CODE_PROBLEMS_MAX = 100

export const CODE_INDEX_STATUSES = ['queued', 'running', 'succeeded', 'failed'] as const
export const CodeIndexStatusSchema = z.enum(CODE_INDEX_STATUSES)
export type CodeIndexStatus = z.infer<typeof CodeIndexStatusSchema>

/** Why the index was built: after a sync, because someone asked, or because the settings changed. */
export const CODE_INDEX_TRIGGERS = ['sync', 'rebuild', 'settings'] as const
export const CodeIndexTriggerSchema = z.enum(CODE_INDEX_TRIGGERS)
export type CodeIndexTrigger = z.infer<typeof CodeIndexTriggerSchema>

const count = z.int().nonnegative()

export const CodeIndexStatsSchema = z.object({
  /** Files of the branch that are in the index. */
  files: count,
  /** Files left out because of a folder in the settings. */
  excluded: count,
  /** How many of the files had to be read. The others were known from before. */
  parsed: count,
  languages: z.partialRecord(CodeLanguageSchema, count),
  symbols: count,
  chunks: count,
  edges: count,
  /** Pieces that were sent to the AI provider in this job. */
  embedded: count,
  problems: count,
  durationMs: count,
})
export type CodeIndexStats = z.infer<typeof CodeIndexStatsSchema>

export const CodeIndexJobSchema = z.object({
  id: z.uuid(),
  branch: BranchNameSchema,
  trigger: CodeIndexTriggerSchema,
  status: CodeIndexStatusSchema,
  /** The commit that was indexed. Null until the job starts. */
  commitSha: GitShaSchema.nullable(),
  stats: CodeIndexStatsSchema.nullable(),
  problems: z.array(CodeProblemSchema).max(CODE_PROBLEMS_MAX),
  error: z.string().nullable(),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
})
export type CodeIndexJob = z.infer<typeof CodeIndexJobSchema>

const line = z.int().positive()

/** A place in the code of one commit. Lines count from 1, and both are part of it. */
export const CodePlaceSchema = z.object({
  path: RepoPathSchema,
  startLine: line,
  endLine: line,
})
export type CodePlace = z.infer<typeof CodePlaceSchema>

export const CodeSymbolSchema = CodePlaceSchema.extend({
  name: z.string().min(1),
  /** The class of a method. */
  container: z.string().nullable(),
  kind: CodeSymbolKindSchema,
  /** The first line or lines, without the body. */
  signature: z.string(),
  exported: z.boolean(),
})
export type CodeSymbol = z.infer<typeof CodeSymbolSchema>

// Context packages.

/** What the step is about to do. Each gets another mix of pieces. */
export const CONTEXT_PURPOSES = ['plan', 'implement', 'review'] as const
export const ContextPurposeSchema = z.enum(CONTEXT_PURPOSES)
export type ContextPurpose = z.infer<typeof ContextPurposeSchema>

/** Where a piece belongs: most likely changed, good to know, tests, or knowledge from the memory of the project. */
export const CONTEXT_GROUPS = ['change', 'know', 'tests', 'decisions'] as const
export const ContextGroupSchema = z.enum(CONTEXT_GROUPS)
export type ContextGroup = z.infer<typeof ContextGroupSchema>

export const CONTEXT_BUDGET_DEFAULT = 8_000
export const CONTEXT_BUDGET_MIN = 1_000
export const CONTEXT_BUDGET_MAX = 32_000
/** In tokens, as estimated by the platform. */
export const ContextBudgetSchema = z.int().min(CONTEXT_BUDGET_MIN).max(CONTEXT_BUDGET_MAX)

const piece = {
  group: ContextGroupSchema,
  /** Why it is there, in plain words. Made from how the piece was found, never by a model. */
  reasons: z.array(z.string().min(1)).min(1),
  /** From 0 to 1, against the best piece of the package. */
  score: z.number().min(0).max(1),
  tokens: count,
  /** A person asked for it for this story. */
  pinned: z.boolean(),
}

export const CodePieceSchema = CodePlaceSchema.extend({
  type: z.literal('code'),
  ...piece,
  /** The text of the file it is from, to tell whether the file changed since. */
  blobSha: GitShaSchema,
  /** With its class, such as PaymentService.charge. Null for code outside of one. */
  symbol: z.string().nullable(),
  /** Only the signature is in the package. The lines are those of the whole symbol. */
  signatureOnly: z.boolean(),
  certainty: CodeCertaintySchema,
})
export type CodePiece = z.infer<typeof CodePieceSchema>

export const MemoryPieceSchema = z.object({
  type: z.literal('memory'),
  ...piece,
  memoryId: z.uuid(),
  title: z.string(),
})
export type MemoryPiece = z.infer<typeof MemoryPieceSchema>

export const ContextPieceSchema = z.discriminatedUnion('type', [CodePieceSchema, MemoryPieceSchema])
export type ContextPiece = z.infer<typeof ContextPieceSchema>

/** How the search went: also by meaning, or by words and relations only. */
export const CONTEXT_SEARCHES = ['hybrid', 'words'] as const
export const ContextSearchSchema = z.enum(CONTEXT_SEARCHES)
export type ContextSearch = z.infer<typeof ContextSearchSchema>

export const CONTEXT_TASK_MAX = 20_000

export const ContextPackageSchema = z.object({
  id: z.uuid(),
  /** The step that got it. Null when a person tried it out. */
  runId: z.uuid().nullable(),
  stepId: z.string().nullable(),
  /** The key of the story, such as DEMO-7. */
  story: z.string().nullable(),
  purpose: ContextPurposeSchema,
  task: z.string().max(CONTEXT_TASK_MAX),
  branch: BranchNameSchema,
  /** The commit whose files are in it. */
  commitSha: GitShaSchema,
  search: ContextSearchSchema,
  budget: ContextBudgetSchema,
  /** Never more than the budget. */
  tokens: count,
  pieces: z.array(ContextPieceSchema),
  /** What was found, but did not fit. */
  leftOut: z.object({ count, places: z.array(z.string()).max(20) }),
  createdAt: z.iso.datetime(),
})
export type ContextPackage = z.infer<typeof ContextPackageSchema>

/** A person wants a piece in every package of a story, or never in one. */
export const CONTEXT_CHOICES = ['pin', 'remove'] as const
export const ContextChoiceKindSchema = z.enum(CONTEXT_CHOICES)
export type ContextChoiceKind = z.infer<typeof ContextChoiceKindSchema>

/** One choice for a story. */
export const ContextChoiceSchema = z.object({
  path: RepoPathSchema,
  /** With its class. Empty for the whole file. */
  symbol: z.string().max(500),
  choice: ContextChoiceKindSchema,
})
export type ContextChoice = z.infer<typeof ContextChoiceSchema>

/** The answer of GET /projects/:key/context/choices?storyId= */
export const ContextChoiceListSchema = z.object({ choices: z.array(ContextChoiceSchema) })
export type ContextChoiceList = z.infer<typeof ContextChoiceListSchema>

export const ContextChoiceListQuerySchema = z.object({ storyId: z.uuid() })

/** The body of PUT /projects/:key/context/choices. */
export const SetContextChoiceInputSchema = z.strictObject({
  storyId: z.uuid(),
  path: RepoPathSchema,
  symbol: z.string().max(500).default(''),
  /** Null takes the choice back. */
  choice: ContextChoiceKindSchema.nullable(),
})
export type SetContextChoiceInput = z.input<typeof SetContextChoiceInputSchema>

/** A review is about these files. */
const changedFiles = z.array(RepoPathSchema).max(500)

/** The body of POST /projects/:key/context/packages: what somebody would get for a task. */
export const MakeContextInputSchema = z.strictObject({
  task: z.string().trim().min(1).max(CONTEXT_TASK_MAX),
  purpose: ContextPurposeSchema.default('implement'),
  /** The default branch when it is left out, or when its files are not in the index. */
  branch: BranchNameSchema.optional(),
  /** Without it, the budget of the project. */
  budget: ContextBudgetSchema.optional(),
  /** With a story, what people pinned or removed for it counts. */
  storyId: z.uuid().optional(),
  changed: changedFiles.optional(),
})
export type MakeContextInput = z.input<typeof MakeContextInputSchema>

/** What a step did with a file of its package. `not_known`: its agent does not tell what it opens. */
export const CONTEXT_USES = ['changed', 'opened', 'not_opened', 'not_known'] as const
export const ContextUseSchema = z.enum(CONTEXT_USES)
export type ContextUse = z.infer<typeof ContextUseSchema>

/** A package with its texts, which are not stored with it. */
export const ContextPackageWithTextsSchema = z.object({
  package: ContextPackageSchema,
  /** The text of each piece, in the same order. Null when it is gone: an old commit, or a deleted memory. */
  texts: z.array(z.string().nullable()),
  /** What the step did with each piece, in the same order. Left out for a package that no run used yet. */
  uses: z.array(ContextUseSchema).optional(),
})
export type ContextPackageWithTexts = z.infer<typeof ContextPackageWithTextsSchema>

// What a step of a run gets.

/** Why a step started without its package. */
export const CONTEXT_MISSING = ['not_indexed', 'too_slow', 'unreachable', 'failed'] as const
export const ContextMissingSchema = z.enum(CONTEXT_MISSING)
export type ContextMissing = z.infer<typeof ContextMissingSchema>

/** What the window that has the run says about the package of a step. */
export const StepContextSchema = z.object({
  stepId: z.string(),
  purpose: ContextPurposeSchema,
  /** Null when the step started without one. */
  packageId: z.uuid().nullable(),
  pieces: count,
  tokens: count,
  /** Pieces whose file was another one on the computer of the developer. */
  changed: count,
  missing: ContextMissingSchema.nullable(),
})
export type StepContext = z.infer<typeof StepContextSchema>

// How good the packages were for real runs.

/** The numbers of one week. A share is `found` of `files`, and there is none when `files` is 0. */
export const ContextQualityWeekSchema = z.object({
  /** Its Monday, in UTC. */
  week: z.iso.date(),
  /** Steps with a package. */
  steps: count,
  /** Steps that started without one, although they should have had one. */
  without: count,
  /** Files that the steps changed and that were there before, and how many of them were in the package. */
  changed: z.object({ files: count, found: count }),
  /** Files in the packages, and how many of them were opened or changed. Only of steps where that is known. */
  given: z.object({ steps: count, files: count, used: count }),
  /** Steps whose agent does not tell what it opens, or whose recording was paused. */
  notKnown: count,
})
export type ContextQualityWeek = z.infer<typeof ContextQualityWeekSchema>

/** The answer of GET /projects/:key/context/quality: the last weeks, oldest first. */
export const ContextQualitySchema = z.object({ weeks: z.array(ContextQualityWeekSchema) })
export type ContextQuality = z.infer<typeof ContextQualitySchema>

// Search and relations.

export const CODE_SEARCH_LIMIT_MAX = 50

/** The query of GET /projects/:key/context/search. */
export const CodeSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(1_000),
  branch: BranchNameSchema.optional(),
  limit: z.coerce.number().int().min(1).max(CODE_SEARCH_LIMIT_MAX).default(20),
})
export type CodeSearchQuery = z.infer<typeof CodeSearchQuerySchema>

export const CodeSearchHitSchema = CodePlaceSchema.extend({
  blobSha: GitShaSchema,
  /** With its class. Null for code outside of one. */
  symbol: z.string().nullable(),
  kind: CodeSymbolKindSchema.nullable(),
  /** The signature, or the first line that says something. */
  signature: z.string(),
  reasons: z.array(z.string().min(1)).min(1),
  certainty: CodeCertaintySchema,
})
export type CodeSearchHit = z.infer<typeof CodeSearchHitSchema>

const searched = { branch: BranchNameSchema, commitSha: GitShaSchema }

export const CodeSearchResultSchema = z.object({
  ...searched,
  search: ContextSearchSchema,
  /** Best first. */
  hits: z.array(CodeSearchHitSchema),
})
export type CodeSearchResult = z.infer<typeof CodeSearchResultSchema>

/** The query of GET /projects/:key/context/neighbours. */
export const CodeNeighboursQuerySchema = z.object({
  path: RepoPathSchema,
  /** With its class, such as PaymentService.charge. Without it, the whole file. */
  symbol: z.string().trim().min(1).max(500).optional(),
  branch: BranchNameSchema.optional(),
})
export type CodeNeighboursQuery = z.infer<typeof CodeNeighboursQuerySchema>

/** One relation of a file or a symbol with another place. */
export const CodeNeighbourSchema = z.object({
  kind: CodeEdgeKindSchema,
  /** `out`: what was asked for imports, calls, tests or uses the other place. `in`: the other way round. */
  direction: z.enum(['in', 'out']),
  path: RepoPathSchema,
  blobSha: GitShaSchema,
  /** With its class, or a route such as `GET /users`. Null for the whole file. */
  symbol: z.string().nullable(),
  /** The lines of the symbol. Null when it is not known where it is. */
  lines: z.object({ start: line, end: line }).nullable(),
  /** The symbol of the asked file that the relation is about. */
  of: z.string().nullable(),
  certainty: CodeCertaintySchema,
  /** For `changes_with`: in how many commits. */
  times: count,
})
export type CodeNeighbour = z.infer<typeof CodeNeighbourSchema>

export const CodeNeighboursSchema = z.object({
  ...searched,
  path: RepoPathSchema,
  blobSha: GitShaSchema,
  symbol: z.string().nullable(),
  symbols: z.array(CodeSymbolSchema.omit({ path: true })),
  neighbours: z.array(CodeNeighbourSchema),
  /** True when there are more than are listed. */
  truncated: z.boolean(),
})
export type CodeNeighbours = z.infer<typeof CodeNeighboursSchema>

// Settings.

/** A folder that stays out of the index, such as generated/. */
const folder = z
  .string()
  .trim()
  .transform((path) => path.replace(/^\.?\/+|\/+$/g, ''))
  .pipe(RepoPathSchema)

/** The setting `context` of a project. */
export const ContextSettingsSchema = z.object({
  /** Whether agent steps get a package. The index is there either way, for the page and the search. */
  enabled: z.boolean().default(true),
  /** Whether code goes to the AI provider to be found by meaning. It then leaves the platform. */
  embeddings: z.boolean().default(false),
  budget: ContextBudgetSchema.default(CONTEXT_BUDGET_DEFAULT),
  exclude: z.array(folder).max(50).default([]),
})
export type ContextSettings = z.infer<typeof ContextSettingsSchema>

/** What the settings of a project say about context. A part that cannot be read counts as not set, so embeddings are off. */
export function contextSettingsOf(settings: Record<string, unknown>): ContextSettings {
  const saved = z.record(z.string(), z.unknown()).safeParse(settings.context).data ?? {}
  const { enabled, embeddings, budget, exclude } = ContextSettingsSchema.shape
  return {
    enabled: enabled.safeParse(saved.enabled).data ?? true,
    embeddings: embeddings.safeParse(saved.embeddings).data ?? false,
    budget: budget.safeParse(saved.budget).data ?? CONTEXT_BUDGET_DEFAULT,
    exclude: exclude.safeParse(saved.exclude).data ?? [],
  }
}

/** The answer of GET /projects/:key/context: how the index is, and what is set. */
export const ContextStatusSchema = z.object({
  /** False when no repository is linked. Everything else is then empty. */
  linked: z.boolean(),
  settings: ContextSettingsSchema,
  embeddings: z.object({
    /** Whether the platform has a model for it. */
    available: z.boolean(),
    /** Pieces of code in the index, and how many of them can be found by meaning. */
    pieces: count,
    embedded: count,
  }),
  /** Those with files on the platform, the default one first. */
  branches: z.array(
    z.object({
      name: BranchNameSchema,
      isDefault: z.boolean(),
      /** The commit of the latest sync. */
      syncedSha: GitShaSchema,
      syncedAt: z.iso.datetime().nullable(),
      /** The commit in the index. Null when it is not there yet. */
      indexedSha: GitShaSchema.nullable(),
    }),
  ),
  /** The latest jobs, the newest first. */
  jobs: z.array(CodeIndexJobSchema),
})
export type ContextStatus = z.infer<typeof ContextStatusSchema>
