// The index in Postgres, for one branch. Each search puts texts forward, and a text can be at several paths.
import { and, asc, eq, inArray, or, sql, type SQL } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { codeBlobs, codeChunks, codeEdges, codeSymbols, repoBlobs, repoFiles } from '../db/schema.js'
import { EDGE_FIELDS, indexable } from './indexer.js'
import type { CodeStore, FileHit } from './store.js'
import { NAME_WEIGHT, OTHER_PIECES, TEXT_WEIGHT } from './store.js'

/** Less alike than this is not related. */
const MIN_SIMILARITY = 0.3
/** Pieces that the search by meaning looks at for each file it is asked for. */
const PIECES_PER_FILE = 3
/** One file such as a generated client can have relations with every other. */
const EDGES_MAX = 20_000

const SYMBOL_FIELDS = {
  sha: codeSymbols.sha,
  name: codeSymbols.name,
  container: codeSymbols.container,
  kind: codeSymbols.kind,
  signature: codeSymbols.signature,
  startLine: codeSymbols.startLine,
  endLine: codeSymbols.endLine,
  exported: codeSymbols.exported,
}

function groupBySha<T extends { sha: string }>(rows: T[]): Map<string, Omit<T, 'sha'>[]> {
  const groups = new Map<string, Omit<T, 'sha'>[]>()
  for (const { sha, ...row } of rows) {
    const group = groups.get(sha)
    if (group) group.push(row)
    else groups.set(sha, [row])
  }
  return groups
}

export interface IndexedBranch {
  id: string
  repositoryId: string
  /** Folders that the project leaves out. */
  exclude: readonly string[]
  /** The model of the vectors, when the project searches by meaning. */
  embeddingModel: string | null
}

/** The words come from `wordsOf()`, which leaves only letters, digits, _ and $. */
const lexeme = (word: string) => `'${word}'`

export function dbStore(db: Db, { id: branchId, repositoryId, exclude, embeddingModel }: IndexedBranch): CodeStore {
  let files: Promise<Map<string, string>> | null = null
  /** The text of each path. */
  const shas = () =>
    (files ??= db
      .select({ path: repoFiles.path, sha: sql<string>`${repoFiles.blobSha}` })
      .from(repoFiles)
      .where(indexable(branchId, exclude))
      .then((rows) => new Map(rows.map(({ path, sha }) => [path, sha]))))
  const onBranch = (sha: SQL) => sql`exists (
    select 1 from ${repoFiles} where ${and(eq(repoFiles.blobSha, sha), indexable(branchId, exclude))})`
  /** Puts paths in the place of texts, in the same order. */
  const located = async (hits: { sha: string; score: number }[], limit: number): Promise<FileHit[]> => {
    const paths = new Map<string, string[]>()
    for (const [path, sha] of await shas()) paths.set(sha, [...(paths.get(sha) ?? []), path])
    return hits
      .flatMap(({ sha, score }) => (paths.get(sha) ?? []).map((path) => ({ path, score: Number(score) })))
      .sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : 1))
      .slice(0, limit)
  }
  const shasOf = async (paths: string[]) => {
    const known = await shas()
    return new Map(paths.flatMap((path): [string, string][] => (known.has(path) ? [[path, known.get(path)!]] : [])))
  }

  return {
    paths: async () => [...(await shas()).keys()].sort(),

    async frequency(words) {
      if (words.length === 0) return { pieces: 0, of: new Map() }
      const list = sql.join(
        words.map((word) => sql`(${word}::text, ${lexeme(word)}::tsquery)`),
        sql`, `,
      )
      const [pieces, { rows }] = await Promise.all([
        db.$count(codeChunks, eq(codeChunks.repositoryId, repositoryId)),
        db.execute<{ word: string; count: number }>(sql`
          select w.word, (select count(*)::int from code_chunks c where c.repository_id = ${repositoryId} and c.search @@ w.query) as count
          from (values ${list}) as w(word, query)`),
      ])
      return { pieces, of: new Map(rows.map(({ word, count }) => [word, count])) }
    },

    async byWords(weights, limit) {
      const words = [...weights]
      if (words.length === 0) return []
      const any = words.map(([word]) => lexeme(word)).join(' | ')
      // For D, C, B and A: words of the text have no weight of their own, which is D.
      const by = `{${TEXT_WEIGHT},${TEXT_WEIGHT},${TEXT_WEIGHT},${NAME_WEIGHT}}`
      const score = sql.join(
        words.map(
          ([word, weight]) => sql`${weight}::float8 * ts_rank(${by}::real[], c.search, ${lexeme(word)}::tsquery)`,
        ),
        sql` + `,
      )
      const { rows } = await db.execute<{ sha: string; score: number }>(sql`
        select s.sha, max(s.score) + ${OTHER_PIECES}::float8 * (sum(s.score) - max(s.score)) as score
        from (
          select c.sha, ${score} as score from code_chunks c
          where c.repository_id = ${repositoryId} and c.search @@ ${any}::tsquery and ${onBranch(sql`c.sha`)}
        ) s
        group by s.sha order by 2 desc, s.sha limit ${limit}`)
      return located(rows, limit)
    },

    async byMeaning(vector, limit) {
      if (embeddingModel === null) return []
      const wanted = JSON.stringify(vector)
      const rows = await db.transaction(async (tx) => {
        // The index is shared by all projects. Without this, filtering its first matches can leave too few.
        await tx.execute(sql`set local hnsw.iterative_scan = strict_order`)
        const found = await tx.execute<{ sha: string; distance: number }>(sql`
          select c.sha, c.embedding <=> ${wanted}::halfvec as distance from code_chunks c
          where c.repository_id = ${repositoryId} and c.embedding_model = ${embeddingModel} and ${onBranch(sql`c.sha`)}
          order by c.embedding <=> ${wanted}::halfvec limit ${limit * PIECES_PER_FILE}`)
        return found.rows
      })
      const best = new Map<string, number>()
      for (const { sha, distance } of rows) {
        const score = 1 - Number(distance)
        if (score >= MIN_SIMILARITY && score > (best.get(sha) ?? 0)) best.set(sha, score)
      }
      return located(
        [...best].map(([sha, score]) => ({ sha, score })),
        limit,
      )
    },

    async byNames(names) {
      if (names.length === 0) return []
      const { rows } = await db.execute<{ path: string; name: string }>(sql`
        select distinct ${repoFiles.path} as path, lower(s.name) as name
        from code_symbols s join ${repoFiles} on ${eq(repoFiles.blobSha, sql`s.sha`)}
        where s.repository_id = ${repositoryId} and lower(s.name) in ${names} and ${indexable(branchId, exclude)}
        order by 1, 2`)
      return rows
    },

    async changes() {
      const { rows } = await db.execute<{ path: string; times: number }>(sql`
        select e.path, max(e.times)::int as times from (
          select from_path as path, times from code_edges where branch_id = ${branchId} and kind = 'changes_with'
          union all
          select to_path, times from code_edges where branch_id = ${branchId} and kind = 'changes_with'
        ) e group by e.path`)
      return new Map(rows.map(({ path, times }) => [path, times]))
    },

    async edges(paths) {
      if (paths.length === 0) return []
      return (
        db
          .select(EDGE_FIELDS)
          .from(codeEdges)
          .where(
            and(
              eq(codeEdges.branchId, branchId),
              or(inArray(codeEdges.fromPath, paths), inArray(codeEdges.toPath, paths)),
            ),
          )
          // So that the same question always has the same answer.
          .orderBy(
            asc(codeEdges.fromPath),
            asc(codeEdges.fromSymbol),
            asc(codeEdges.kind),
            asc(codeEdges.toPath),
            asc(codeEdges.toSymbol),
          )
          .limit(EDGES_MAX)
      )
    },

    async read(paths) {
      const wanted = await shasOf(paths)
      const unique = [...new Set(wanted.values())]
      if (unique.length === 0) return []
      const of = <T extends typeof repoBlobs | typeof codeBlobs | typeof codeSymbols | typeof codeChunks>(table: T) =>
        and(eq(table.repositoryId, repositoryId), inArray(table.sha, unique))
      const [texts, symbols, pieces] = await Promise.all([
        db.select({ sha: repoBlobs.sha, text: repoBlobs.content }).from(repoBlobs).where(of(repoBlobs)),
        db
          .select(SYMBOL_FIELDS)
          .from(codeSymbols)
          .where(of(codeSymbols))
          .orderBy(asc(codeSymbols.sha), asc(codeSymbols.position)),
        db
          .select({ sha: codeChunks.sha, startLine: codeChunks.startLine, endLine: codeChunks.endLine })
          .from(codeChunks)
          .where(of(codeChunks))
          .orderBy(asc(codeChunks.sha), asc(codeChunks.position)),
      ])
      const textOf = new Map(texts.map((row) => [row.sha, row.text]))
      const symbolsOf = groupBySha(symbols)
      const piecesOf = groupBySha(pieces)
      return [...wanted].flatMap(([path, sha]) => {
        const text = textOf.get(sha)
        if (text === undefined) return []
        return [
          {
            path,
            sha,
            text,
            symbols: symbolsOf.get(sha) ?? [],
            pieces: piecesOf.get(sha) ?? [],
          },
        ]
      })
    },
  }
}
