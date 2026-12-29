// The context of a project for people and their coding agents. Whoever may see the project may search its code and make
// packages, as in the code browser. Owners and leads change the settings and build the index again. Only an owner lets
// code go to the AI provider.
import { isDeepStrictEqual } from 'node:util'
import {
  areStorableSettings,
  contextSettingsOf,
  type CodeIndexJob,
  type CodeNeighbours,
  type CodeNeighboursQuery,
  type CodeSearchQuery,
  type CodeSearchResult,
  type ContextChoiceList,
  type ContextPackageWithTexts,
  type ContextQuality,
  type ContextSettings,
  type ContextStatus,
  type MakeContextInputSchema,
  type Me,
  type SetContextChoiceInputSchema,
} from '@adlc/contracts'
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { AiClient } from '../ai/client.js'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import {
  codeChunks,
  codeIndexJobs,
  codeSymbols,
  contextChoices,
  contextPackages,
  memoryItems,
  projectRepositories,
  projects,
  repoBlobs,
  repoBranches,
  stories,
} from '../db/schema.js'
import { HttpError, notFound } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { announce, auditEntry, lockProject, type Caller } from '../projects/service.js'
import type { CodeIndexRunner, IndexJobRow } from './jobs.js'
import {
  choicesOf,
  makePackage,
  openCode,
  storyKey,
  toContextPackage,
  vectorFor,
  type PackageOptions,
  type PackageRow,
} from './packages.js'
import { aroundPlace, findCode, symbolsOf } from './search.js'
import { qualityOfProject, useEventsOf, useOfPiece, usesOf } from './usage.js'

const JOBS_LISTED = 20

export interface ContextDeps {
  db: Db
  bus: EventBus
  ai: AiClient | null
  /** Null when the API makes no index. */
  index: CodeIndexRunner | null
}
type Reading = Pick<ContextDeps, 'db' | 'ai'>

const iso = (date: Date) => date.toISOString()
const isoOrNull = (date: Date | null) => date?.toISOString() ?? null

const toJob = ({ repositoryId, requestedById, ...job }: IndexJobRow): CodeIndexJob => {
  void [repositoryId, requestedById]
  return {
    ...job,
    createdAt: iso(job.createdAt),
    startedAt: isoOrNull(job.startedAt),
    finishedAt: isoOrNull(job.finishedAt),
  }
}

const repositoryOf = async (db: Pick<Db, 'select'>, projectId: string) => {
  const [found] = await db
    .select({ id: projectRepositories.id })
    .from(projectRepositories)
    .where(eq(projectRepositories.projectId, projectId))
  return found?.id ?? null
}

export async function getContextStatus({ db, ai }: Reading, me: Me, key: string): Promise<ContextStatus> {
  const { project } = await loadProjectAccess(db, me, key)
  const settings = contextSettingsOf(project.settings)
  const available = ai?.embeddingsAvailable ?? false
  const repositoryId = await repositoryOf(db, project.id)
  if (!repositoryId) {
    return { linked: false, settings, embeddings: { available, pieces: 0, embedded: 0 }, branches: [], jobs: [] }
  }
  const model = (available && ai?.embeddingModel) || null
  const [branches, jobs, [count]] = await Promise.all([
    db
      .select()
      .from(repoBranches)
      .where(and(eq(repoBranches.repositoryId, repositoryId), isNotNull(repoBranches.indexedSha)))
      .orderBy(desc(repoBranches.isDefault), repoBranches.name),
    db
      .select()
      .from(codeIndexJobs)
      .where(eq(codeIndexJobs.repositoryId, repositoryId))
      .orderBy(desc(codeIndexJobs.createdAt), desc(codeIndexJobs.id))
      .limit(JOBS_LISTED),
    db
      .select({
        pieces: sql<number>`count(*)::int`,
        embedded: sql<number>`(count(*) filter (where embedding_model = ${model}::text))::int`,
      })
      .from(codeChunks)
      .where(eq(codeChunks.repositoryId, repositoryId)),
  ])
  return {
    linked: true,
    settings,
    embeddings: { available, ...count! },
    branches: branches.map(({ name, isDefault, indexedSha, indexedAt, codeIndexedSha }) => ({
      name,
      isDefault,
      syncedSha: indexedSha!,
      syncedAt: isoOrNull(indexedAt),
      indexedSha: codeIndexedSha,
    })),
    jobs: jobs.map(toJob),
  }
}

export async function searchCode(
  { db, ai }: Reading,
  me: Me,
  key: string,
  { q, branch, limit }: CodeSearchQuery,
  options: PackageOptions,
): Promise<CodeSearchResult> {
  const { project } = await loadProjectAccess(db, me, key)
  const code = await openCode(db, project, branch ?? null, ai)
  const vector = await vectorFor(ai, code.settings, q, options)
  const hits = await findCode(code.store, q, { limit, vector })
  return { branch: code.branch, commitSha: code.commitSha, search: vector ? 'hybrid' : 'words', hits }
}

export async function getNeighbours(
  { db, ai }: Reading,
  me: Me,
  key: string,
  { path, symbol: asked, branch }: CodeNeighboursQuery,
): Promise<CodeNeighbours> {
  const { project } = await loadProjectAccess(db, me, key)
  const code = await openCode(db, project, branch ?? null, ai)
  const symbol = asked ?? null
  const around = await aroundPlace(code.store, path, symbol)
  if (!around) throw notFound('This file is not in the index.')
  const { file, neighbours, truncated } = around
  const symbols = symbolsOf(file)
  return {
    branch: code.branch,
    commitSha: code.commitSha,
    path,
    blobSha: file.sha,
    symbol,
    symbols,
    neighbours,
    truncated,
  }
}

/** A story of the project, or a 404. */
async function storyIn(db: Pick<Db, 'select'>, projectId: string, storyId: string) {
  const [story] = await db
    .select()
    .from(stories)
    .where(and(eq(stories.id, storyId), eq(stories.projectId, projectId)))
  if (!story) throw notFound('There is no such story.')
  return story
}

/** What somebody would get for a task. */
export async function tryPackage(
  { db, ai }: Reading,
  me: Me,
  key: string,
  { storyId, changed, budget, branch, ...input }: z.output<typeof MakeContextInputSchema>,
  options: PackageOptions,
): Promise<ContextPackageWithTexts> {
  const { project } = await loadProjectAccess(db, me, key)
  if (storyId) await storyIn(db, project.id, storyId)
  const request = {
    ...input,
    branch: branch ?? null,
    storyId: storyId ?? null,
    ...(budget ? { budget } : {}),
    ...(changed ? { changed } : {}),
    userId: me.user.id,
  }
  return makePackage(db, ai, project, request, options)
}

export async function getPackage(db: Db, me: Me, key: string, id: string): Promise<ContextPackageWithTexts> {
  const { project } = await loadProjectAccess(db, me, key)
  // Anything but a uuid would make the database fail.
  const [row] = z.uuid().safeParse(id).success
    ? await db
        .select()
        .from(contextPackages)
        .where(and(eq(contextPackages.id, id), eq(contextPackages.projectId, project.id)))
    : []
  if (!row) throw notFound('There is no such context package.')
  const [story, texts, events] = await Promise.all([
    row.storyId ? storyKey(db, project, row.storyId) : null,
    textsOf(db, project.id, row),
    row.runId ? useEventsOf(db, [row.runId]) : [],
  ])
  const read = { package: toContextPackage(row, story), texts }
  // Before the window says that the step got it, nothing is known at all.
  const isGiven = events.some(({ type, stepId }) => type === 'context.given' && stepId === row.stepId)
  if (!row.runId || !row.stepId || !isGiven) return read
  const use = usesOf(events)(row.runId, row.stepId)
  return { ...read, uses: row.pieces.map((piece) => useOfPiece(use, piece)) }
}

/** How good the packages of real runs were, by week. */
export async function getQuality(db: Db, me: Me, key: string): Promise<ContextQuality> {
  const { project } = await loadProjectAccess(db, me, key)
  return { weeks: await qualityOfProject(db, project.id) }
}

/** The texts of a stored package, as far as they are still there. */
async function textsOf(db: Db, projectId: string, { pieces }: PackageRow): Promise<(string | null)[]> {
  const repositoryId = await repositoryOf(db, projectId)
  const shas = [...new Set(pieces.flatMap((piece) => (piece.type === 'code' ? [piece.blobSha] : [])))]
  const ids = pieces.flatMap((piece) => (piece.type === 'memory' ? [piece.memoryId] : []))
  const hasCode = repositoryId !== null && shas.length > 0
  const [blobs, symbols, memory] = await Promise.all([
    hasCode
      ? db
          .select({ sha: repoBlobs.sha, content: repoBlobs.content })
          .from(repoBlobs)
          .where(and(eq(repoBlobs.repositoryId, repositoryId), inArray(repoBlobs.sha, shas)))
      : [],
    hasCode
      ? db
          .select({ sha: codeSymbols.sha, startLine: codeSymbols.startLine, signature: codeSymbols.signature })
          .from(codeSymbols)
          .where(and(eq(codeSymbols.repositoryId, repositoryId), inArray(codeSymbols.sha, shas)))
      : [],
    ids.length > 0
      ? db
          .select({ id: memoryItems.id, content: memoryItems.content })
          .from(memoryItems)
          .where(and(eq(memoryItems.projectId, projectId), inArray(memoryItems.id, ids)))
      : [],
  ])
  const lines = new Map(blobs.map(({ sha, content }) => [sha, content.split('\n')]))
  return pieces.map((piece) => {
    if (piece.type === 'memory') return memory.find(({ id }) => id === piece.memoryId)?.content ?? null
    const own = lines.get(piece.blobSha)?.slice(piece.startLine - 1, piece.endLine)
    if (!own) return null
    if (!piece.signatureOnly) return own.join('\n')
    const symbol = symbols.find(({ sha, startLine }) => sha === piece.blobSha && startLine === piece.startLine)
    return symbol?.signature ?? own.find((line) => line.trim() !== '')?.trim() ?? ''
  })
}

export async function listChoices(db: Db, me: Me, key: string, storyId: string): Promise<ContextChoiceList> {
  const { project } = await loadProjectAccess(db, me, key)
  await storyIn(db, project.id, storyId)
  return { choices: await choicesOf(db, storyId) }
}

/** Pins a place for a story, leaves it out of its packages, or takes that back. It is part of the story's content. */
export async function setChoice(
  db: Db,
  caller: Caller,
  key: string,
  { storyId, path, symbol, choice }: z.output<typeof SetContextChoiceInputSchema>,
): Promise<ContextChoiceList> {
  return db.transaction(async (tx) => {
    const { project, actor } = await lockProject(tx, caller.me, key, 'project.view')
    const story = await storyIn(tx, project.id, storyId)
    assertCan(actor, 'story.edit', { ownerId: story.assigneeId })
    const place = and(
      eq(contextChoices.storyId, storyId),
      eq(contextChoices.path, path),
      eq(contextChoices.symbol, symbol),
    )
    const [before] = await tx.select().from(contextChoices).where(place)
    if ((before?.choice ?? null) !== choice) {
      if (choice === null) await tx.delete(contextChoices).where(place)
      else {
        const userId = caller.me.user.id
        await tx
          .insert(contextChoices)
          .values({ storyId, path, symbol, choice, userId })
          .onConflictDoUpdate({
            target: [contextChoices.storyId, contextChoices.path, contextChoices.symbol],
            set: { choice, userId },
          })
      }
      const about = { path, symbol }
      const target = { action: 'story.context_changed', targetType: 'story', targetId: storyId }
      const values = { before: { ...about, choice: before?.choice ?? null }, after: { ...about, choice } }
      await recordAudit(tx, auditEntry(caller, project, { ...target, ...values }))
    }
    return { choices: await choicesOf(tx, storyId) }
  })
}

export async function getContextSettings(db: Db, me: Me, key: string): Promise<ContextSettings> {
  const { project } = await loadProjectAccess(db, me, key)
  return contextSettingsOf(project.settings)
}

export async function updateContextSettings(
  { db, bus, index }: ContextDeps,
  caller: Caller,
  key: string,
  context: ContextSettings,
): Promise<ContextSettings> {
  const changed = await db.transaction(async (tx) => {
    const { project, actor } = await lockProject(tx, caller.me, key, 'context.manage')
    assertCan(actor, 'context.manage')
    const before = contextSettingsOf(project.settings)
    if (isDeepStrictEqual(before, context)) return null
    // Code then leaves the platform, so it is for the owner, as with evidence.
    if (before.embeddings !== context.embeddings) assertCan(actor, 'project.update')
    const settings = { ...project.settings, context }
    if (!areStorableSettings(settings)) {
      throw new HttpError(400, 'invalid_request', 'These settings are too large to save.')
    }
    await tx.update(projects).set({ settings }).where(eq(projects.id, project.id))
    const target = { action: 'project.context_settings_changed', targetType: 'project', targetId: project.id }
    await recordAudit(tx, auditEntry(caller, project, { ...target, before: { ...before }, after: { ...context } }))
    const isOther = before.embeddings !== context.embeddings || !isDeepStrictEqual(before.exclude, context.exclude)
    return { project, repositoryId: isOther ? await repositoryOf(tx, project.id) : null }
  })
  if (changed) announce(bus, caller, changed.project, 'updated')
  // The index has other files now, or other vectors.
  if (changed?.repositoryId) {
    await index?.enqueue(changed.repositoryId, 'settings', { requestedById: caller.me.user.id })
  }
  return context
}

/** Builds the index of all branches again. */
export async function rebuildIndex(deps: ContextDeps, caller: Caller, key: string): Promise<ContextStatus> {
  const { db, index } = deps
  const { project, actor } = await loadProjectAccess(db, caller.me, key)
  assertCan(actor, 'context.manage')
  if (!index) throw new HttpError(503, 'code_index_unavailable', 'The code index is not running on the server.')
  const repositoryId = await repositoryOf(db, project.id)
  if (!repositoryId) throw notFound('No repository is linked to this project.')
  const { client } = caller
  await index.enqueue(repositoryId, 'rebuild', { requestedById: caller.me.user.id, ...(client ? { client } : {}) })
  return getContextStatus(deps, caller.me, key)
}
