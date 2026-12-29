// Brings the code index of one branch up to date:
//   1. Files whose text is new are read as code. What is in them belongs to the text, so other branches have it as well.
//   2. The relations are worked out from what all files of the branch say, and only those that differ are written.
//   3. When the project wants it, pieces without a vector go to the AI provider.
// Each part can be interrupted: the next job finds what is there and goes on.
import {
  CODE_PROBLEMS_MAX,
  contextSettingsOf,
  type CodeIndexStats,
  type CodeIndexTrigger,
  type CodeLanguage,
  type CodeProblem,
} from '@adlc/contracts'
import { redactSecrets } from '@adlc/core'
import { and, asc, eq, gte, inArray, ne, notExists, sql, type SQL } from 'drizzle-orm'
import { setImmediate } from 'node:timers/promises'
import type { AiClient } from '../ai/client.js'
import { AiError } from '../ai/errors.js'
import type { Db } from '../db/client.js'
import {
  codeBlobs,
  codeChunks,
  codeEdges,
  codeSymbols,
  projectRepositories,
  projects,
  repoBlobs,
  repoBranches,
  repoFiles,
} from '../db/schema.js'
import { HttpError } from '../errors.js'
import { repositoryToken } from '../repos/connections.js'
import { GitError } from '../repos/git.js'
import { remoteUrlOf, type RepositoryRow, type SyncDeps } from '../repos/sync.js'
import { changedTogether, readHistory } from './history.js'
import { languageOf, readCode, READER_VERSION, type FileRead } from './reader.js'
import { isConfigFile, relationsOf, type Edge } from './relations.js'
import { vectorOf } from './words.js'

export interface IndexerDeps extends SyncDeps {
  ai?: AiClient | null | undefined
}

export interface IndexTarget {
  repositoryId: string
  branch: string
  trigger: CodeIndexTrigger
  /** When it was asked for. A rebuild leaves out what was read since, for another branch or before a restart. */
  createdAt: Date
}

export interface Indexed {
  commitSha: string
  stats: CodeIndexStats
  problems: CodeProblem[]
  /** What did not work, although the index can be used. */
  warning: string | null
}

export interface IndexFile {
  path: string
  sha: string
  size: number
}

/** Texts that are read from the database at once. */
const READ_BATCH_BYTES = 4 * 1024 * 1024
const READ_BATCH_FILES = 100
const ROWS = 1_000
const EMBEDDING_BATCH = 64
/** The longest text of a piece that goes to the provider. Only a file with one long line has more. */
const EMBEDDED_MAX = 8_000

const chunksOf = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))

async function textsOf(db: Db, repositoryId: string, shas: string[]): Promise<Map<string, string>> {
  const texts = new Map<string, string>()
  for (const part of chunksOf(shas, READ_BATCH_FILES)) {
    const rows = await db
      .select({ sha: repoBlobs.sha, content: repoBlobs.content })
      .from(repoBlobs)
      .where(and(eq(repoBlobs.repositoryId, repositoryId), inArray(repoBlobs.sha, part)))
    for (const { sha, content } of rows) texts.set(sha, content)
  }
  return texts
}

/** The files of a branch that can be in the index: those with text, outside of the folders that the project leaves out. */
export const indexable = (branchId: string | SQL | typeof repoBranches.id, exclude: readonly string[]) =>
  and(
    eq(repoFiles.branchId, branchId),
    eq(repoFiles.status, 'stored'),
    ...exclude.map(
      (folder) => sql`${repoFiles.path} <> ${folder} and not starts_with(${repoFiles.path}, ${`${folder}/`})`,
    ),
  )

/** The branch as the last sync left it. Its commit and its files are of the same moment. Null when it is gone. */
async function readBranch(db: Db, { repositoryId, branch: name }: IndexTarget) {
  return db.transaction(
    async (tx) => {
      const [found] = await tx
        .select({ branch: repoBranches, repository: projectRepositories, settings: projects.settings })
        .from(repoBranches)
        .innerJoin(projectRepositories, eq(projectRepositories.id, repoBranches.repositoryId))
        .innerJoin(projects, eq(projects.id, projectRepositories.projectId))
        .where(and(eq(repoBranches.repositoryId, repositoryId), eq(repoBranches.name, name)))
      if (!found?.branch.indexedSha) return null
      const settings = contextSettingsOf(found.settings)
      const files = await tx
        .select({ path: repoFiles.path, sha: sql<string>`${repoFiles.blobSha}`, size: repoFiles.size })
        .from(repoFiles)
        .where(indexable(found.branch.id, settings.exclude))
        .orderBy(asc(repoFiles.path))
      const all = await tx.$count(
        repoFiles,
        and(eq(repoFiles.branchId, found.branch.id), eq(repoFiles.status, 'stored')),
      )
      return { ...found, settings, files, excluded: all - files.length, commitSha: found.branch.indexedSha }
    },
    { isolationLevel: 'repeatable read' },
  )
}

/** Null when the branch or the repository is gone. */
export async function indexBranch(
  deps: IndexerDeps,
  target: IndexTarget,
  signal: AbortSignal,
): Promise<Indexed | null> {
  const started = performance.now()
  const { db } = deps
  const found = await readBranch(db, target)
  if (!found) return null
  const { branch, repository, settings, files, excluded, commitSha } = found

  const parsed = await readFiles(db, target, files, signal)
  await dropUnused(db, repository.id, settings.exclude)
  const edges = await relate(deps, repository, branch, files, signal)

  let embedded = 0
  let warning: string | null = null
  if (settings.embeddings && deps.ai?.embeddingsAvailable) {
    try {
      for await (const sent of embedPieces(db, deps.ai, repository.id, files, signal)) embedded += sent
    } catch (error) {
      if (!(error instanceof AiError)) throw error
      warning = `Search by meaning is not complete. ${redactSecrets(error.message)}`
    }
  }
  signal.throwIfAborted()

  await db
    .update(repoBranches)
    .set({ codeIndexedSha: commitSha, codeIndexedAt: new Date() })
    .where(eq(repoBranches.id, branch.id))
  const { problems, ...counts } = await countIndex(db, repository.id, files)
  const durationMs = Math.round(performance.now() - started)
  return {
    commitSha,
    stats: { files: files.length, excluded, parsed, ...counts, edges, embedded, problems: problems.length, durationMs },
    problems: problems.slice(0, CODE_PROBLEMS_MAX),
    warning,
  }
}

// 1. What is in each file.

/** Reads the files that are not in the index yet, and says how many. A rebuild also reads what is there. */
async function readFiles(db: Db, target: IndexTarget, files: IndexFile[], signal: AbortSignal): Promise<number> {
  const { repositoryId } = target
  // The same text can be at two places. The one whose name says the language wins.
  const wanted = new Map<string, IndexFile>()
  for (const file of files) {
    const known = wanted.get(file.sha)
    if (!known || (languageOf(known.path) === null && languageOf(file.path) !== null)) wanted.set(file.sha, file)
  }
  for (const part of chunksOf([...wanted.keys()], ROWS)) {
    const known = await db
      .select({ sha: codeBlobs.sha, language: codeBlobs.language })
      .from(codeBlobs)
      .where(
        and(
          eq(codeBlobs.repositoryId, repositoryId),
          inArray(codeBlobs.sha, part),
          eq(codeBlobs.reader, READER_VERSION),
          target.trigger === 'rebuild' ? gte(codeBlobs.createdAt, target.createdAt) : undefined,
        ),
      )
    for (const { sha, language } of known) if (language === languageOf(wanted.get(sha)!.path)) wanted.delete(sha)
  }

  let batch: IndexFile[] = []
  let bytes = 0
  const flush = async () => {
    await readBatch(db, repositoryId, batch, signal)
    batch = []
    bytes = 0
  }
  for (const file of wanted.values()) {
    if (batch.length === READ_BATCH_FILES || (batch.length > 0 && bytes + file.size > READ_BATCH_BYTES)) await flush()
    batch.push(file)
    bytes += file.size
  }
  if (batch.length > 0) await flush()
  return wanted.size
}

async function readBatch(db: Db, repositoryId: string, files: IndexFile[], signal: AbortSignal): Promise<void> {
  const paths = new Map(files.map(({ sha, path }) => [sha, path]))
  const texts = and(eq(repoBlobs.repositoryId, repositoryId), inArray(repoBlobs.sha, [...paths.keys()]))
  const blobs = await textsOf(db, repositoryId, [...paths.keys()])
  const read = new Map<string, { file: FileRead; vectors: string[] }>()
  for (const [sha, content] of blobs) {
    const file = await readCode(paths.get(sha)!, content)
    const lines = content.split('\n')
    const vectors = file.pieces.map(({ startLine, endLine }) => {
      const names = file.symbols.filter((symbol) => symbol.startLine >= startLine && symbol.startLine <= endLine)
      return vectorOf(
        lines.slice(startLine - 1, endLine).join('\n'),
        names.map(({ name }) => name),
      )
    })
    read.set(sha, { file, vectors })
    // Reading blocks everything else in the API, for some milliseconds. Between two files, others get their turn.
    await setImmediate()
    signal.throwIfAborted()
  }

  await db.transaction(async (tx) => {
    // A sync may have dropped a text in the meantime. The lock keeps the others until they are written.
    const there = await tx
      .select({ sha: repoBlobs.sha })
      .from(repoBlobs)
      .where(texts)
      .orderBy(repoBlobs.sha)
      .for('key share')
    const results = there.flatMap(({ sha }) => {
      const result = read.get(sha)
      return result ? [{ sha, ...result }] : []
    })
    if (results.length === 0) return
    const shas = results.map(({ sha }) => sha)
    await tx
      .insert(codeBlobs)
      .values(
        results.map(({ sha, file: { language, problem, facts } }) => {
          return { repositoryId, sha, language, problem, facts, reader: READER_VERSION }
        }),
      )
      .onConflictDoUpdate({
        target: [codeBlobs.repositoryId, codeBlobs.sha],
        set: {
          language: sql`excluded.language`,
          problem: sql`excluded.problem`,
          facts: sql`excluded.facts`,
          reader: sql`excluded.reader`,
          createdAt: sql`now()`,
        },
      })

    await tx.delete(codeSymbols).where(and(eq(codeSymbols.repositoryId, repositoryId), inArray(codeSymbols.sha, shas)))
    const symbols = results.flatMap(({ sha, file }) =>
      file.symbols.map((symbol, position) => ({ repositoryId, sha, position, ...symbol })),
    )
    for (const rows of chunksOf(symbols, ROWS)) await tx.insert(codeSymbols).values(rows)

    // A piece with the same lines keeps its vector, which cost money.
    for (const { sha, file } of results) {
      const ofFile = and(eq(codeChunks.repositoryId, repositoryId), eq(codeChunks.sha, sha))
      await tx.delete(codeChunks).where(and(ofFile, gte(codeChunks.position, file.pieces.length)))
    }
    const pieces = results.flatMap(({ sha, file, vectors }) =>
      file.pieces.map((piece, position) => {
        return { repositoryId, sha, position, ...piece, search: sql`${vectors[position]}::tsvector` }
      }),
    )
    const same = sql`code_chunks.start_line = excluded.start_line and code_chunks.end_line = excluded.end_line`
    for (const rows of chunksOf(pieces, ROWS)) {
      await tx
        .insert(codeChunks)
        .values(rows)
        .onConflictDoUpdate({
          target: [codeChunks.repositoryId, codeChunks.sha, codeChunks.position],
          set: {
            startLine: sql`excluded.start_line`,
            endLine: sql`excluded.end_line`,
            search: sql`excluded.search`,
            embedding: sql`case when ${same} then code_chunks.embedding end`,
            embeddingModel: sql`case when ${same} then code_chunks.embedding_model end`,
          },
        })
    }
  })
}

/** What no branch has by now, or only in folders that the project leaves out. */
async function dropUnused(db: Db, repositoryId: string, exclude: readonly string[]): Promise<void> {
  const used = db
    .select({ one: sql`1` })
    .from(repoFiles)
    .innerJoin(repoBranches, eq(repoBranches.id, repoFiles.branchId))
    .where(
      and(
        eq(repoBranches.repositoryId, repositoryId),
        eq(repoFiles.blobSha, codeBlobs.sha),
        indexable(repoBranches.id, exclude),
      ),
    )
  await db.delete(codeBlobs).where(and(eq(codeBlobs.repositoryId, repositoryId), notExists(used)))
}

// 2. How the files are related.

async function relate(
  deps: IndexerDeps,
  repository: RepositoryRow,
  branch: typeof repoBranches.$inferSelect,
  files: IndexFile[],
  signal: AbortSignal,
): Promise<number> {
  const { db } = deps
  const facts = new Map<string, typeof codeBlobs.$inferSelect.facts>()
  const symbols = new Map<string, Pick<typeof codeSymbols.$inferSelect, 'name' | 'container' | 'kind'>[]>()
  for (const part of chunksOf([...new Set(files.map(({ sha }) => sha))], ROWS)) {
    const blobs = await db
      .select({ sha: codeBlobs.sha, facts: codeBlobs.facts })
      .from(codeBlobs)
      .where(and(eq(codeBlobs.repositoryId, repository.id), inArray(codeBlobs.sha, part)))
    for (const blob of blobs) facts.set(blob.sha, blob.facts)
    const rows = await db
      .select({
        sha: codeSymbols.sha,
        name: codeSymbols.name,
        container: codeSymbols.container,
        kind: codeSymbols.kind,
      })
      .from(codeSymbols)
      .where(and(eq(codeSymbols.repositoryId, repository.id), inArray(codeSymbols.sha, part)))
      .orderBy(asc(codeSymbols.sha), asc(codeSymbols.position))
    for (const { sha, ...symbol } of rows) {
      const known = symbols.get(sha)
      if (known) known.push(symbol)
      else symbols.set(sha, [symbol])
    }
  }
  const configs = new Map<string, string>()
  const configFiles = files.filter(({ path }) => isConfigFile(path))
  const texts = await textsOf(db, repository.id, [...new Set(configFiles.map(({ sha }) => sha))])
  for (const { path, sha } of configFiles) if (texts.has(sha)) configs.set(path, texts.get(sha)!)

  const read = files.flatMap(({ path, sha }) => {
    const said = facts.get(sha)
    return said ? [{ path, facts: said, symbols: symbols.get(sha) ?? [] }] : []
  })
  const paths = new Set(files.map(({ path }) => path))
  const edges = await relationsOf(read, paths, configs)
  const history = await historyOf(deps, repository, branch.name, signal)
  if (history) edges.push(...changedTogether(history, paths))
  await saveEdges(db, branch.id, edges, history === null)
  return db.$count(codeEdges, eq(codeEdges.branchId, branch.id))
}

/** Null when GitHub did not answer. The index is still useful then, with what was known before. */
async function historyOf(deps: IndexerDeps, repository: RepositoryRow, branch: string, signal: AbortSignal) {
  try {
    const token = await repositoryToken(deps, repository)
    const options = { token, signal, allowFile: deps.remoteUrl !== undefined }
    return await readHistory({ url: remoteUrlOf(deps, repository), branch, options, workDir: deps.workDir })
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof GitError || error instanceof HttpError) return null
    throw error
  }
}

export const EDGE_FIELDS = {
  kind: codeEdges.kind,
  fromPath: codeEdges.fromPath,
  fromSymbol: codeEdges.fromSymbol,
  toPath: codeEdges.toPath,
  toSymbol: codeEdges.toSymbol,
  certainty: codeEdges.certainty,
  times: codeEdges.times,
}

/** Writes the relations of the files where one differs. After most commits, those are few. */
async function saveEdges(db: Db, branchId: string, edges: Edge[], keepHistory: boolean): Promise<void> {
  const ours = and(eq(codeEdges.branchId, branchId), keepHistory ? ne(codeEdges.kind, 'changes_with') : undefined)
  const byFile = (all: Edge[]) => {
    const files = new Map<string, { edges: Edge[]; lines: string[] }>()
    for (const edge of all) {
      const file = files.get(edge.fromPath) ?? { edges: [], lines: [] }
      file.edges.push(edge)
      const { kind, fromSymbol, toPath, toSymbol, certainty, times } = edge
      file.lines.push(JSON.stringify([kind, fromSymbol, toPath, toSymbol, certainty, times]))
      files.set(edge.fromPath, file)
    }
    return files
  }
  const textOf = (file: { lines: string[] } | undefined) => file?.lines.sort().join('\n') ?? ''
  await db.transaction(async (tx) => {
    // The branch can be gone by now, and its relations with it.
    const [branch] = await tx
      .select({ id: repoBranches.id })
      .from(repoBranches)
      .where(eq(repoBranches.id, branchId))
      .for('key share')
    if (!branch) return
    const before = byFile(await tx.select(EDGE_FIELDS).from(codeEdges).where(ours))
    const after = byFile(edges)
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter(
      (path) => textOf(before.get(path)) !== textOf(after.get(path)),
    )
    for (const part of chunksOf(changed, ROWS)) {
      await tx.delete(codeEdges).where(and(ours, inArray(codeEdges.fromPath, part)))
    }
    const rows = changed.flatMap((path) => after.get(path)?.edges ?? [])
    for (const part of chunksOf(rows, ROWS))
      await tx.insert(codeEdges).values(part.map((edge) => ({ branchId, ...edge })))
  })
}

// 3. Search by meaning.

/** What the provider gets for a piece: where it is, and its text. Anything that looks like a secret is left out. */
export function textToEmbed(path: string, inside: string | null, text: string): string {
  return redactSecrets([path, ...(inside ? [inside] : []), text].join('\n').slice(0, EMBEDDED_MAX))
}

/** Gives a vector to each piece that has none of this model, and says after each batch how many were sent. */
async function* embedPieces(
  db: Db,
  ai: AiClient,
  repositoryId: string,
  files: IndexFile[],
  signal: AbortSignal,
): AsyncGenerator<number> {
  const model = ai.embeddingModel!
  const paths = new Map(files.map(({ sha, path }) => [sha, path]))
  for (const part of chunksOf([...paths.keys()], READ_BATCH_FILES)) {
    const missing = await db
      .select({
        sha: codeChunks.sha,
        position: codeChunks.position,
        startLine: codeChunks.startLine,
        endLine: codeChunks.endLine,
        // The smallest symbol around the beginning of the piece.
        inside: sql<string | null>`(
          select concat_ws('.', s.container, s.name) from code_symbols s
          where s.repository_id = code_chunks.repository_id and s.sha = code_chunks.sha
            and s.start_line <= code_chunks.start_line and s.end_line >= code_chunks.start_line
          order by s.end_line - s.start_line, s.position limit 1)`,
      })
      .from(codeChunks)
      .where(
        and(
          eq(codeChunks.repositoryId, repositoryId),
          inArray(codeChunks.sha, part),
          sql`${codeChunks.embeddingModel} is distinct from ${model}`,
        ),
      )
      .orderBy(asc(codeChunks.sha), asc(codeChunks.position))
    if (missing.length === 0) continue
    const shas = [...new Set(missing.map(({ sha }) => sha))]
    const lines = new Map([...(await textsOf(db, repositoryId, shas))].map(([sha, text]) => [sha, text.split('\n')]))
    for (const batch of chunksOf(missing, EMBEDDING_BATCH)) {
      const texts = batch.map(({ sha, startLine, endLine, inside }) => {
        const piece = lines.get(sha)?.slice(startLine - 1, endLine) ?? []
        return textToEmbed(paths.get(sha)!, inside, piece.join('\n'))
      })
      const vectors = await ai.embed(texts, { signal })
      await db.transaction(async (tx) => {
        for (const [i, { sha, position, startLine, endLine }] of batch.entries()) {
          await tx
            .update(codeChunks)
            .set({ embedding: vectors[i]!, embeddingModel: model })
            .where(
              and(
                eq(codeChunks.repositoryId, repositoryId),
                eq(codeChunks.sha, sha),
                eq(codeChunks.position, position),
                eq(codeChunks.startLine, startLine),
                eq(codeChunks.endLine, endLine),
              ),
            )
        }
      })
      yield batch.length
    }
  }
}

// What the index has.

async function countIndex(db: Db, repositoryId: string, files: IndexFile[]) {
  const paths = new Map<string, string[]>()
  for (const { sha, path } of files) paths.set(sha, [...(paths.get(sha) ?? []), path])
  const languages: Partial<Record<CodeLanguage, number>> = {}
  const problems: CodeProblem[] = []
  let symbols = 0
  let chunks = 0
  for (const part of chunksOf([...paths.keys()], ROWS)) {
    // Written out, because drizzle leaves the names of tables out of what is selected from one table.
    const ofBlob = (table: 'code_symbols' | 'code_chunks') => sql<number>`(
      select count(*)::int from ${sql.identifier(table)} t
      where t.repository_id = code_blobs.repository_id and t.sha = code_blobs.sha)`
    const rows = await db
      .select({
        sha: codeBlobs.sha,
        language: codeBlobs.language,
        problem: codeBlobs.problem,
        symbols: ofBlob('code_symbols'),
        chunks: ofBlob('code_chunks'),
      })
      .from(codeBlobs)
      .where(and(eq(codeBlobs.repositoryId, repositoryId), inArray(codeBlobs.sha, part)))
    for (const row of rows) {
      const at = paths.get(row.sha)!
      symbols += row.symbols * at.length
      chunks += row.chunks * at.length
      if (row.language) languages[row.language] = (languages[row.language] ?? 0) + at.length
      if (row.problem) for (const path of at) problems.push({ path, problem: row.problem })
    }
  }
  problems.sort((a, b) => (a.path < b.path ? -1 : 1))
  return { languages, symbols, chunks, problems }
}
