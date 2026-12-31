import { EMBEDDING_DIMENSIONS, type CodePiece, type ContextPackage } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAiClient } from '../ai/client.js'
import { sendJson, startFakeProvider } from '../ai/fakeProvider.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import {
  contextChoices,
  contextPackages,
  memoryItems,
  organizations,
  projectRepositories,
  projects,
  repoBranches,
  stories,
} from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { GitHubClient } from '../repos/github.js'
import { RepoSyncRunner } from '../repos/jobs.js'
import { createTestRepository } from '../repos/testRepository.js'
import { dbStore } from './dbStore.js'
import { CodeIndexRunner } from './jobs.js'
import { memoryStore, readFile } from './memoryStore.js'
import { makePackage, type PackageRequest } from './packages.js'
import { rankFiles } from './rank.js'
import { SHOP } from './shop.js'
import { understand } from './task.js'

// The index is made once: the tests only read it.
let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let remote: Awaited<ReturnType<typeof createTestRepository>>
let provider: Awaited<ReturnType<typeof startFakeProvider>>
let workDir: string
let project: typeof projects.$inferSelect
let story: string

const TASK = 'Retry failed payments'
const ai = () =>
  createAiClient({
    baseUrl: provider.url,
    apiKey: 'key',
    chatModel: 'chat',
    embeddingModel: 'embed',
    contextWindow: null,
  })
/** A text about a mail points one way, and every other text another. */
const vectorOf = (text: string) =>
  Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === (/mail|letter/i.test(text) ? 0 : 1) ? 1 : 0))

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 })

beforeAll(async () => {
  database = await createTestDatabase()
  connection = openDb(database.url)
  const { db } = connection
  await runMigrations(db)
  provider = await startFakeProvider()
  provider.answer(({ body }, response) => {
    const data = (body!.input as string[]).map((text, index) => ({ index, embedding: vectorOf(text) }))
    sendJson(response, 200, { data })
  })
  const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
  const values = { orgId: org!.id, key: 'SHOP', name: 'Shop', settings: { context: { embeddings: true } } }
  ;[project] = (await db.insert(projects).values(values).returning()) as [typeof project]
  const [row] = await db.insert(stories).values({ projectId: project.id, number: 7, title: TASK }).returning()
  story = row!.id
  const [repository] = await db
    .insert(projectRepositories)
    .values({ projectId: project.id, owner: 'octocat', name: 'shop' })
    .returning()
  remote = await createTestRepository()
  await remote.commit(SHOP)
  workDir = await mkdtemp(join(tmpdir(), 'adlc-work-'))
  const deps = { db, github: new GitHubClient(), cipher: null, remoteUrl: () => remote.url, workDir }
  const syncs = new RepoSyncRunner(deps)
  await syncs.enqueue(repository!.id, 'startup')
  await syncs.idle()
  const index = new CodeIndexRunner({ ...deps, ai: ai() })
  await index.follow(repository!.id)
  await index.idle()
})
afterAll(async () => {
  await provider?.close()
  await connection?.close()
  await database?.drop()
  await remote?.remove()
  if (workDir) await rm(workDir, { recursive: true, force: true })
})
beforeEach(async () => {
  await connection.db.delete(contextPackages)
  await connection.db.delete(contextChoices)
  await connection.db.delete(memoryItems)
})

/** With `off`, the project does not search by meaning. */
const make = (request: Partial<PackageRequest> = {}, embeddings = false) =>
  makePackage(
    connection.db,
    ai(),
    { ...project, settings: { context: { embeddings } } },
    { task: TASK, purpose: 'implement', ...request },
  )
const paths = ({ pieces }: ContextPackage) =>
  new Set(pieces.filter((piece): piece is CodePiece => piece.type === 'code').map(({ path }) => path))

describe('the index in Postgres', () => {
  it('ranks as the one in memory does', async () => {
    const { db } = connection
    const [branch] = await db.select().from(repoBranches)
    const read = await Promise.all(
      Object.entries(SHOP).map(async ([path, text]) => [path, await readFile(path, path, text)] as const),
    )
    const stores = [
      dbStore(db, { id: branch!.id, repositoryId: branch!.repositoryId, exclude: [], embeddingModel: null }),
      await memoryStore(new Map(read)),
    ]
    for (const task of [TASK, 'Send the newsletter with `sendNewsletter`', 'src/jobs/queue.ts runs jobs']) {
      const [ours, other] = await Promise.all(
        stores.map((store) => rankFiles(store, understand(task), { purpose: 'plan' })),
      )
      expect(ours!.files.map(({ path }) => path)).toEqual(other!.files.map(({ path }) => path))
      ours!.files.forEach(({ score }, i) => expect(score).toBeCloseTo(other!.files[i]!.score, 4))
    }
  })

  it('leaves out folders that the project left out after the index was made', async () => {
    const [branch] = await connection.db.select().from(repoBranches)
    const about = { id: branch!.id, repositoryId: branch!.repositoryId, embeddingModel: null }
    const store = dbStore(connection.db, { ...about, exclude: ['src/payments'] })
    const { files } = await rankFiles(store, understand(TASK), { purpose: 'plan' })
    expect((await store.paths()).some((path) => path.startsWith('src/payments/'))).toBe(false)
    expect(files.filter(({ found }) => found.some(({ by }) => by === 'words')).map(({ path }) => path)).not.toContain(
      'src/payments/service.ts',
    )
  })
})

describe('a package', () => {
  it('has its places, its commit and the texts, and is stored without them', async () => {
    const made = await make({ storyId: story })
    expect(made.package).toMatchObject({
      story: 'SHOP-7',
      branch: 'main',
      commitSha: remote.git('rev-parse', 'HEAD'),
      search: 'words',
    })
    expect(made.package.pieces[0]).toMatchObject({
      path: 'src/payments/service.ts',
      blobSha: remote.git('rev-parse', 'HEAD:src/payments/service.ts'),
    })
    expect(made.texts).toHaveLength(made.package.pieces.length)
    const [row] = await connection.db.select().from(contextPackages)
    expect(row).toMatchObject({ id: made.package.id, pieces: made.package.pieces })
    expect(JSON.stringify(row)).not.toContain('waiting.push')
  })

  it('is the same for the same task', async () => {
    const [one, two] = [await make(), await make()]
    expect(two.package.pieces).toEqual(one.package.pieces)
    expect(two.texts).toEqual(one.texts)
  })

  it('finds by meaning when the project wants it, and goes on without the provider', async () => {
    const task = 'Letters to customers'
    expect(paths((await make({ task })).package)).not.toContain('src/mail/newsletter.ts')
    const found = await make({ task }, true)
    expect(found.package.search).toBe('hybrid')
    expect(paths(found.package)).toContain('src/mail/newsletter.ts')
    const failures: unknown[] = []
    const away = createAiClient({
      baseUrl: 'http://127.0.0.1:9',
      apiKey: 'key',
      chatModel: 'chat',
      embeddingModel: 'embed',
      contextWindow: null,
    })
    const without = await makePackage(
      connection.db,
      away,
      project,
      { task: TASK, purpose: 'plan' },
      { onFallback: (error) => failures.push(error) },
    )
    expect(without.package.search).toBe('words')
    expect(failures.length).toBeGreaterThan(0)
  })

  it('has pinned memory, and accepted memory about the task', async () => {
    const item = {
      projectId: project.id,
      scope: 'project' as const,
      kind: 'decision' as const,
      status: 'accepted' as const,
    }
    await connection.db.insert(memoryItems).values([
      { ...item, title: 'Use tabs', content: 'Never spaces.', pinned: true },
      { ...item, title: 'Payments are idempotent', content: 'By the key of the request.' },
      { ...item, title: 'Payments may be slow', content: 'Only an idea.', status: 'proposed' },
      { ...item, title: 'Colours', content: 'Blue.' },
    ])
    const { package: made } = await make()
    const titles = made.pieces.flatMap((piece) => (piece.type === 'memory' ? [piece.title] : []))
    expect(titles).toEqual(['Use tabs', 'Payments are idempotent'])
  })

  it('follows what people chose for the story', async () => {
    await connection.db.insert(contextChoices).values([
      { storyId: story, path: 'src/mail/newsletter.ts', symbol: 'sendNewsletter', choice: 'pin' },
      { storyId: story, path: 'src/jobs/queue.ts', choice: 'remove' },
    ])
    const chosen = paths((await make({ storyId: story })).package)
    expect(chosen).toContain('src/mail/newsletter.ts')
    expect(chosen).not.toContain('src/jobs/queue.ts')
    expect(paths((await make()).package)).toContain('src/jobs/queue.ts')
  })

  it('uses the default branch when the one of the run is not there', async () => {
    expect((await make({ branch: 'feature/new' })).package.branch).toBe('main')
  })

  it('needs an index', async () => {
    const { db } = connection
    const [other] = await db.insert(projects).values({ orgId: project.orgId, key: 'NEW', name: 'New' }).returning()
    await expect(makePackage(db, null, other!, { task: TASK, purpose: 'plan' })).rejects.toMatchObject({
      code: 'code_not_indexed',
    })
    await db.delete(projects).where(eq(projects.id, other!.id))
  })
})
