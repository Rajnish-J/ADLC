// Context packages: what a task needs to know, found in the code index and in the memory of the project. The same task
// on the same commit gives the same package. It checks no permission: the caller has checked that the person may see
// the code of the project.
import {
  contextSettingsOf,
  type ContextPackage,
  type ContextPurpose,
  type ContextSearch,
  type ContextSettings,
} from '@adlc/contracts'
import { and, asc, desc, eq, isNotNull, isNull, lt, sql } from 'drizzle-orm'
import { AiError, type AiClient } from '../ai/client.js'
import type { Db } from '../db/client.js'
import {
  contextChoices,
  contextPackages,
  memoryItems,
  projectRepositories,
  projects,
  repoBranches,
  stories,
} from '../db/schema.js'
import { HttpError } from '../errors.js'
import { searchMemory } from '../memory/search.js'
import { dbStore } from './dbStore.js'
import { pack, type Choice, type MemoryText } from './pack.js'
import { rankFiles } from './rank.js'
import type { CodeStore } from './store.js'
import { understand } from './task.js'

/** What the memory search and the provider get of a long task. */
const MEMORY_QUERY_MAX = 1_000
const EMBEDDED_MAX = 8_000
const EMBED_TIMEOUT_MS = 5_000
const MEMORY_ITEMS = 5
/** How long a package is kept that no step got. */
const TRIED_DAYS = 30

type ProjectRow = typeof projects.$inferSelect
export type PackageRow = typeof contextPackages.$inferSelect

export interface PackageRequest {
  task: string
  purpose: ContextPurpose
  /** The default branch when it is left out, or when its files are not in the index. */
  branch?: string | null
  budget?: number
  storyId?: string | null
  /** For a review: the files that it is about. */
  changed?: string[]
  /** The step that gets it. */
  run?: { runId: string; stepId: string } | null
  userId?: string | null
}

export interface MadePackage {
  package: ContextPackage
  /** The text of each piece, in the same order. It is not stored with the package. */
  texts: string[]
}

export interface PackageOptions {
  /** Called when the provider could not be used and the search went on without it, for the log. */
  onFallback?: (error: unknown) => void
}

/** The code of a project that can be searched. */
export interface SearchableCode {
  store: CodeStore
  branch: string
  commitSha: string
  settings: ContextSettings
}

export async function openCode(
  db: Db,
  project: ProjectRow,
  branch: string | null,
  ai: AiClient | null,
): Promise<SearchableCode> {
  const settings = contextSettingsOf(project.settings)
  const branches = await db
    .select({ branch: repoBranches })
    .from(repoBranches)
    .innerJoin(projectRepositories, eq(projectRepositories.id, repoBranches.repositoryId))
    .where(and(eq(projectRepositories.projectId, project.id), isNotNull(repoBranches.codeIndexedSha)))
    .orderBy(desc(repoBranches.isDefault), asc(repoBranches.name))
  const found = branches.find((one) => one.branch.name === branch) ?? branches.find((one) => one.branch.isDefault)
  if (!found?.branch.indexedSha) {
    throw new HttpError(409, 'code_not_indexed', 'The code of this project is not in the index yet.')
  }
  const { id, repositoryId, name, indexedSha } = found.branch
  const embeddingModel = settings.embeddings && ai?.embeddingsAvailable ? ai.embeddingModel : null
  const store = dbStore(db, { id, repositoryId, exclude: settings.exclude, embeddingModel })
  return { store, branch: name, commitSha: indexedSha, settings }
}

/** The vector of a task. Null when the project does not search by meaning, or the provider cannot be used. */
export async function vectorFor(
  ai: AiClient | null,
  { embeddings }: ContextSettings,
  text: string,
  { onFallback }: PackageOptions = {},
): Promise<number[] | null> {
  if (!embeddings || !ai?.embeddingsAvailable) return null
  const signal = AbortSignal.timeout(EMBED_TIMEOUT_MS)
  try {
    return (await ai.embed([text.slice(0, EMBEDDED_MAX)], { signal }))[0]!
  } catch (error) {
    if (!(error instanceof AiError) && !signal.aborted) throw error
    onFallback?.(error)
    return null
  }
}

export async function makePackage(
  db: Db,
  ai: AiClient | null,
  project: ProjectRow,
  request: PackageRequest,
  options: PackageOptions = {},
): Promise<MadePackage> {
  const { task, purpose, storyId = null, changed = [], run = null, userId = null } = request
  const code = await openCode(db, project, request.branch ?? null, ai)
  const budget = request.budget ?? code.settings.budget
  const [vector, memory, choices, story] = await Promise.all([
    vectorFor(ai, code.settings, task, options),
    memoryFor(db, ai, project.id, storyId, task, options),
    storyId ? choicesOf(db, storyId) : [],
    storyId ? storyKey(db, project, storyId) : null,
  ])
  const words = understand(task)
  const ranking = await rankFiles(code.store, words, { purpose, changed, vector })
  const { pieces, texts, tokens, leftOut } = await pack(code.store, ranking, words, {
    purpose,
    budget,
    changed,
    choices,
    memory,
  })

  const search: ContextSearch = vector ? 'hybrid' : 'words'
  const place = { branch: code.branch, commitSha: code.commitSha }
  const values = {
    projectId: project.id,
    storyId,
    userId,
    purpose,
    task,
    ...place,
    search,
    budget,
    tokens,
    pieces,
    leftOut,
  }
  // A step that is handed out again gets a new package in the place of the old one.
  const [row] = await db
    .insert(contextPackages)
    .values({ ...values, runId: run?.runId ?? null, stepId: run?.stepId ?? null })
    .onConflictDoUpdate({
      target: [contextPackages.runId, contextPackages.stepId, contextPackages.purpose],
      set: { ...values, createdAt: new Date() },
    })
    .returning()
  if (!run) {
    const old = lt(contextPackages.createdAt, sql`now() - make_interval(days => ${TRIED_DAYS}::int)`)
    await db
      .delete(contextPackages)
      .where(and(eq(contextPackages.projectId, project.id), isNull(contextPackages.runId), old))
  }
  return { package: toContextPackage(row!, story), texts }
}

export const toContextPackage = (row: PackageRow, story: string | null): ContextPackage => ({
  id: row.id,
  runId: row.runId,
  stepId: row.stepId,
  story,
  purpose: row.purpose,
  task: row.task,
  branch: row.branch,
  commitSha: row.commitSha,
  search: row.search,
  budget: row.budget,
  tokens: row.tokens,
  pieces: row.pieces,
  leftOut: row.leftOut,
  createdAt: row.createdAt.toISOString(),
})

export async function storyKey(db: Db, project: ProjectRow, storyId: string): Promise<string | null> {
  const [story] = await db
    .select({ number: stories.number })
    .from(stories)
    .where(and(eq(stories.id, storyId), eq(stories.projectId, project.id)))
  return story ? `${project.key}-${story.number}` : null
}

export function choicesOf(db: Db, storyId: string): Promise<Choice[]> {
  return db
    .select({ path: contextChoices.path, symbol: contextChoices.symbol, choice: contextChoices.choice })
    .from(contextChoices)
    .where(eq(contextChoices.storyId, storyId))
    .orderBy(asc(contextChoices.path), asc(contextChoices.symbol))
}

/** Accepted items only: what a person pinned, which agents always get, and what goes with the task. */
async function memoryFor(
  db: Db,
  ai: AiClient | null,
  projectId: string,
  storyId: string | null,
  task: string,
  { onFallback }: PackageOptions,
): Promise<MemoryText[]> {
  const q = task.trim().slice(0, MEMORY_QUERY_MAX)
  const [pinned, found] = await Promise.all([
    db
      .select()
      .from(memoryItems)
      .where(
        and(eq(memoryItems.projectId, projectId), eq(memoryItems.pinned, true), eq(memoryItems.status, 'accepted')),
      )
      .orderBy(asc(memoryItems.createdAt), asc(memoryItems.id)),
    q === ''
      ? null
      : searchMemory(
          db,
          ai,
          projectId,
          { q, status: 'accepted', limit: 4 * MEMORY_ITEMS },
          { anyWord: true, ...(onFallback ? { onFallback } : {}) },
        ),
  ])
  const others = (found?.results ?? [])
    .map(({ item }) => item)
    // What was learned for another story is not about this one.
    .filter((item) => !item.pinned && (item.scope === 'project' || item.storyId === storyId))
    .slice(0, MEMORY_ITEMS)
  return [...pinned, ...others].map(({ id, title, content, pinned: isPinned }) => ({
    id,
    title,
    content,
    pinned: isPinned,
  }))
}
