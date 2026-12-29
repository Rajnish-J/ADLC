import { EMBEDDING_DIMENSIONS } from '@adlc/contracts'
import { count, eq, sql, type SQL } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { withDb, type Db } from './client.js'
import { runMigrations } from './migrate.js'
import {
  codeBlobs,
  codeChunks,
  codeEdges,
  codeIndexJobs,
  codeSymbols,
  contextChoices,
  contextPackages,
  organizations,
  projectRepositories,
  projects,
  repoBlobs,
  repoBranches,
  stories,
} from './schema.js'
import { createTestDatabase } from './testDatabase.js'

const SHA = 'b'.repeat(40)
const INDEX = [codeBlobs, codeSymbols, codeChunks, codeEdges, codeIndexJobs]

let database: Awaited<ReturnType<typeof createTestDatabase>>
let ids: { project: string; repository: string; branch: string; story: string }

const run = <T>(work: (db: Db) => Promise<T>) => withDb(database.url, work)
const violates = (constraint: string) => ({ cause: { constraint } })
const counts = (db: Db) =>
  Promise.all(INDEX.map(async (table) => (await db.select({ rows: count() }).from(table))[0]!.rows))

/** What Postgres would do. With a handful of rows it would rather read the table, so it is asked not to. */
const planOf = (query: SQL) =>
  run((db) =>
    db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`)
      const { rows } = await tx.execute<{ 'QUERY PLAN': string }>(sql`explain ${query}`)
      return rows.map((row) => row['QUERY PLAN']).join('\n')
    }),
  )

beforeAll(async () => {
  database = await createTestDatabase()
  await run(runMigrations)
})
afterAll(() => database?.drop())

// Every test starts with one indexed file, which two branches have.
beforeEach(async () => {
  ids = await run(async (db) => {
    await db.delete(projects)
    await db.delete(organizations)
    const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
    const [project] = await db.insert(projects).values({ orgId: org!.id, key: 'ONE', name: 'One' }).returning()
    const [story] = await db.insert(stories).values({ projectId: project!.id, number: 1, title: 'Story' }).returning()
    const [repository] = await db
      .insert(projectRepositories)
      .values({ projectId: project!.id, owner: 'octocat', name: 'hello' })
      .returning()
    const repositoryId = repository!.id
    const [branch, other] = await db
      .insert(repoBranches)
      .values([
        { repositoryId, name: 'main', remoteSha: SHA, isDefault: true },
        { repositoryId, name: 'other', remoteSha: SHA },
      ])
      .returning()
    const file = { repositoryId, sha: SHA }
    await db.insert(repoBlobs).values({ ...file, size: 5, content: 'Hello' })
    const facts = { imports: [], reexports: [], calls: [], uses: [], routes: [] }
    await db.insert(codeBlobs).values({ ...file, language: 'typescript', facts, reader: 1 })
    const place = { ...file, position: 0, startLine: 1, endLine: 1 }
    await db
      .insert(codeSymbols)
      .values({ ...place, name: 'retryPayment', kind: 'function', signature: 'retryPayment()', exported: true })
    await db.insert(codeChunks).values({ ...place, search: sql`to_tsvector('simple', 'retryPayment retry payment')` })
    const edge = { kind: 'imports', fromPath: 'a.ts', toPath: 'b.ts', certainty: 'certain' } as const
    await db.insert(codeEdges).values([
      { branchId: branch!.id, ...edge },
      { branchId: other!.id, ...edge },
    ])
    await db.insert(codeIndexJobs).values({ repositoryId, branch: 'main', trigger: 'sync' })
    return { project: project!.id, repository: repositoryId, branch: branch!.id, story: story!.id }
  })
})

describe('the code index', () => {
  it('shares what is in a file between branches, and keeps relations for each', async () => {
    const after = await run(async (db) => {
      await db.delete(repoBranches).where(eq(repoBranches.id, ids.branch))
      return counts(db)
    })
    expect(after).toEqual([1, 1, 1, 1, 1])
  })

  it('goes with the text of the file', async () => {
    const after = await run(async (db) => {
      await db.delete(repoBlobs)
      return counts(db)
    })
    expect(after).toEqual([0, 0, 0, 2, 1])
  })

  it('goes with the repository when it is disconnected', async () => {
    const after = await run(async (db) => {
      await db.delete(projectRepositories)
      return counts(db)
    })
    expect(after).toEqual([0, 0, 0, 0, 0])
  })

  it('refuses a vector without its model', async () => {
    const embedding = new Array<number>(EMBEDDING_DIMENSIONS).fill(0.5)
    await expect(run((db) => db.update(codeChunks).set({ embedding }))).rejects.toMatchObject(
      violates('code_chunks_embedding_complete'),
    )
    await run((db) => db.update(codeChunks).set({ embedding, embeddingModel: 'text-embedding-3-small' }))
  })
})

describe('the queries of the index use an index', () => {
  it('for words', async () => {
    const plan = await planOf(sql`select sha from code_chunks where search @@ to_tsquery('simple', 'payment')`)
    expect(plan).toContain('code_chunks_search_idx')
  })

  it('for the meaning', async () => {
    const vector = `[${new Array(EMBEDDING_DIMENSIONS).fill(1).join(',')}]`
    const plan = await planOf(sql`select sha from code_chunks order by embedding <=> ${vector}::halfvec limit 5`)
    expect(plan).toContain('code_chunks_embedding_idx')
  })

  it('for a name and for the beginning of one', async () => {
    const symbols = sql`select sha from code_symbols where repository_id = ${ids.repository}`
    expect(await planOf(sql`${symbols} and lower(name) = 'retrypayment'`)).toContain('code_symbols_repository_id_name')
    const beginning = await planOf(sql`${symbols} and lower(name) like 'retry%'`)
    expect(beginning).toContain('code_symbols_repository_id_name')
    expect(beginning).toMatch(/Index Cond: .*~>=~/)
  })

  it('for the neighbours in both directions', async () => {
    const edges = sql`select kind from code_edges where branch_id = ${ids.branch}`
    expect(await planOf(sql`${edges} and from_path = 'a.ts'`)).toContain('code_edges_pk')
    expect(await planOf(sql`${edges} and to_path = 'b.ts'`)).toContain('code_edges_branch_id_to_path_to_symbol_idx')
  })
})

describe('context packages', () => {
  const values = () => ({
    projectId: ids.project,
    storyId: ids.story,
    purpose: 'plan' as const,
    task: 'Retry failed payments',
    branch: 'main',
    commitSha: SHA,
    search: 'words' as const,
    budget: 8_000,
    tokens: 100,
    pieces: [],
    leftOut: { count: 0, places: [] },
  })
  const add = (change = {}) => run((db) => db.insert(contextPackages).values({ ...values(), ...change }))

  it('never exceed their budget', async () => {
    await add({ tokens: 8_000 })
    await expect(add({ tokens: 8_001 })).rejects.toMatchObject(violates('context_packages_within_budget'))
  })

  it('can be tried out many times, and name the step when there is a run', async () => {
    await add()
    await add()
    await expect(add({ stepId: 'implement-1' })).rejects.toMatchObject(violates('context_packages_run_and_step'))
  })

  it('keep one choice for each place of a story', async () => {
    const choose = (choice: 'pin' | 'remove') =>
      run((db) => db.insert(contextChoices).values({ storyId: ids.story, path: 'a.ts', choice }))
    await choose('pin')
    await expect(choose('remove')).rejects.toMatchObject(violates('context_choices_story_id_path_symbol_pk'))
  })
})
