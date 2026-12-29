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
