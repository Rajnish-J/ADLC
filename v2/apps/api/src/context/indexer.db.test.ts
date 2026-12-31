import { EMBEDDING_DIMENSIONS } from '@adlc/contracts'
import { and, asc, eq, sql } from 'drizzle-orm'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAiClient } from '../ai/client.js'
import { sendJson, startFakeProvider } from '../ai/fakeProvider.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import {
  auditLog,
  codeBlobs,
  codeChunks,
  codeEdges,
  codeIndexJobs,
  codeSymbols,
  organizations,
  projectRepositories,
  projects,
  repoBranches,
  repoSyncs,
} from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { EventBus } from '../events/bus.js'
import { GitHubClient } from '../repos/github.js'
import { RepoSyncRunner } from '../repos/jobs.js'
import { createTestRepository } from '../repos/testRepository.js'
import { CodeIndexRunner, type IndexRunnerDeps } from './jobs.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let remote: Awaited<ReturnType<typeof createTestRepository>>
let provider: Awaited<ReturnType<typeof startFakeProvider>>
let workDir: string
let deps: IndexRunnerDeps
let ids: { project: string; repository: string }
let runners: { stop(): Promise<void> }[]

vi.setConfig({ testTimeout: 30_000 })

const SERVICE = 'export class PaymentService {\n  charge() {}\n}\n'
const ROUTES = "import { PaymentService } from './service.js'\nexport const pay = (s: PaymentService) => s.charge()\n"

beforeAll(async () => {
  database = await createTestDatabase()
  connection = openDb(database.url)
  await runMigrations(connection.db)
  provider = await startFakeProvider()
})
afterAll(async () => {
  await provider?.close()
  await connection?.close()
  await database?.drop()
})

beforeEach(async () => {
  const { db } = connection
  await db.delete(projects)
  await db.delete(organizations)
  const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
  const [project] = await db.insert(projects).values({ orgId: org!.id, key: 'ONE', name: 'One' }).returning()
  const [repository] = await db
    .insert(projectRepositories)
    .values({ projectId: project!.id, owner: 'octocat', name: 'hello' })
    .returning()
  ids = { project: project!.id, repository: repository!.id }
  remote = await createTestRepository()
  workDir = await mkdtemp(join(tmpdir(), 'adlc-work-'))
  deps = { db, github: new GitHubClient(), cipher: null, remoteUrl: () => remote.url, workDir }
  runners = []
  provider.requests.length = 0
  provider.answer(({ body }, response) => {
    const embedding = new Array<number>(EMBEDDING_DIMENSIONS).fill(0.5)
    sendJson(response, 200, { data: (body!.input as string[]).map((_, index) => ({ index, embedding })) })
  })
})
afterEach(async () => {
  await Promise.all(runners.map((runner) => runner.stop()))
  await remote?.remove()
  await rm(workDir, { recursive: true, force: true })
})

function indexRunner(overrides: Partial<IndexRunnerDeps> = {}): CodeIndexRunner {
  const created = new CodeIndexRunner({ ...deps, ...overrides })
  runners.push(created)
  return created
}

/** Syncs, and then indexes what moved. The sync tells the index itself in the API; here it is a step of its own. */
async function sync(index: CodeIndexRunner, branch: string | null = null): Promise<void> {
  const syncs = new RepoSyncRunner(deps)
  runners.push(syncs)
  await syncs.enqueue(ids.repository, 'startup', { branch })
  await syncs.idle()
  await index.follow(ids.repository)
  await index.idle()
}

const jobs = () =>
  connection.db.select().from(codeIndexJobs).orderBy(asc(codeIndexJobs.createdAt), asc(codeIndexJobs.id))
const lastJob = async () => (await jobs()).at(-1)!
const settings = (context: object) =>
  connection.db.update(projects).set({ settings: { context } }).where(eq(projects.id, ids.project))
const edges = async (kind?: 'calls' | 'changes_with') =>
  (
    await connection.db
      .select()
      .from(codeEdges)
      .where(kind ? eq(codeEdges.kind, kind) : undefined)
      .orderBy(asc(codeEdges.fromPath), asc(codeEdges.toPath), asc(codeEdges.toSymbol))
  ).map((edge) => `${edge.fromPath}#${edge.fromSymbol} ${edge.toPath}#${edge.toSymbol}`)

describe('the index of a branch', () => {
  it('has the symbols, the pieces and the relations of its files', async () => {
    await remote.commit({ 'src/service.ts': SERVICE, 'src/routes.ts': ROUTES, 'README.md': '# Failed payments\n' })
    await sync(indexRunner())
    const [branch] = await connection.db.select().from(repoBranches)
    expect(branch!.codeIndexedSha).toBe(branch!.indexedSha)
    const job = await lastJob()
    expect(job).toMatchObject({ status: 'succeeded', trigger: 'sync', branch: 'main', commitSha: branch!.indexedSha })
    expect(job.stats).toMatchObject({
      files: 3,
      parsed: 3,
      excluded: 0,
      languages: { typescript: 2 },
      symbols: 3,
      chunks: 3,
      embedded: 0,
      problems: 0,
    })
    expect(await edges('calls')).toEqual(['src/routes.ts#pay src/service.ts#PaymentService.charge'])
    const found = await connection.db
      .select({ line: codeChunks.startLine })
      .from(codeChunks)
      .where(sql`${codeChunks.search} @@ to_tsquery('simple', 'fail & payment')`)
    expect(found).toEqual([{ line: 1 }])
  })

  it('reads nothing when nothing changed, and one file when one did', async () => {
    const index = indexRunner()
    await remote.commit({ 'src/service.ts': SERVICE, 'src/routes.ts': ROUTES })
    await sync(index)
    await sync(index)
    expect(await jobs()).toHaveLength(1)
    await remote.commit({ 'src/service.ts': SERVICE.replace('charge', 'refund') })
    await sync(index)
    expect((await lastJob()).stats).toMatchObject({ files: 2, parsed: 1 })
    // The other file was not read again, but the method it called is gone.
    expect(await edges('calls')).toEqual([])
    expect(await connection.db.$count(codeBlobs)).toBe(2)
  })

  it('shares what was read with other branches', async () => {
    const index = indexRunner()
    await remote.commit({ 'src/service.ts': SERVICE, 'src/routes.ts': ROUTES })
    await sync(index)
    remote.git('checkout', '--quiet', '-b', 'feature')
    await remote.commit({ 'src/routes.ts': 'export {}\n' })
    await sync(index, 'feature')
    expect(await lastJob()).toMatchObject({ branch: 'feature', stats: { files: 2, parsed: 1 } })
    expect(await edges('calls')).toHaveLength(1)
  })

  it('knows which files change together', async () => {
    await remote.commit({ 'a.md': '1', 'b.md': '1', 'c.md': '1' })
    await remote.commit({ 'a.md': '2', 'b.md': '2' })
    await sync(indexRunner())
    expect(await edges('changes_with')).toEqual(['a.md# b.md#'])
  })

  it('keeps what it knew about the history when GitHub does not answer', async () => {
    await remote.commit({ 'a.md': '1', 'b.md': '1' })
    await remote.commit({ 'a.md': '2', 'b.md': '2' })
    await sync(indexRunner())
    const index = indexRunner({ remoteUrl: () => `${remote.url}-gone` })
    await index.enqueue(ids.repository, 'rebuild')
    await index.idle()
    expect((await lastJob()).status).toBe('succeeded')
    expect(await edges('changes_with')).toEqual(['a.md# b.md#'])
  })

  it('names the files it could not read, and goes on', async () => {
    await remote.commit({ 'bad.ts': 'const = = {', 'huge.ts': 'a()\n'.repeat(70_000), 'good.ts': SERVICE })
    await sync(indexRunner())
    const job = await lastJob()
    expect(job).toMatchObject({ status: 'succeeded', stats: { files: 3, problems: 2 } })
    expect(job.problems).toEqual([
      { path: 'bad.ts', problem: 'syntax_error' },
      { path: 'huge.ts', problem: 'too_large' },
    ])
  })

  it('leaves out the folders of the settings', async () => {
    const index = indexRunner()
    await remote.commit({ 'generated/a.ts': SERVICE, 'generated.ts': ROUTES })
    await sync(index)
    await settings({ exclude: ['generated'] })
    await index.enqueue(ids.repository, 'settings')
    await index.idle()
    expect((await lastJob()).stats).toMatchObject({ files: 1, excluded: 1, parsed: 0 })
    expect(await connection.db.select({ name: codeSymbols.name }).from(codeSymbols)).toEqual([{ name: 'pay' }])
  })
})

describe('the jobs', () => {
  it('go on after a restart, without doubles', async () => {
    await remote.commit({ 'src/service.ts': SERVICE, 'src/routes.ts': ROUTES })
    const first = indexRunner()
    await sync(first)
    const before = await edges()
    await first.stop()
    // As a restart leaves it: one file is missing, and the job still says that it runs.
    await connection.db.delete(codeBlobs).where(eq(codeBlobs.sha, remote.git('rev-parse', 'HEAD:src/routes.ts')))
    await connection.db.update(codeIndexJobs).set({ status: 'running', finishedAt: null })
    const second = indexRunner()
    await second.start()
    await second.idle()
    const all = await jobs()
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ status: 'succeeded', stats: { files: 2, parsed: 1, symbols: 3, chunks: 2 } })
    expect(await edges()).toEqual(before)
  })

  it('are made at the start for repositories from before there was an index', async () => {
    await remote.commit({ 'src/service.ts': SERVICE })
    const syncs = new RepoSyncRunner(deps)
    runners.push(syncs)
    await syncs.enqueue(ids.repository, 'startup')
    await syncs.idle()
    const index = indexRunner()
    await index.start()
    await index.idle()
    expect((await lastJob()).status).toBe('succeeded')
    await index.start()
    await index.idle()
    expect(await jobs()).toHaveLength(1)
  })

  it('read the files again after a new version of the reader', async () => {
    const index = indexRunner()
    await remote.commit({ 'src/service.ts': SERVICE, 'src/routes.ts': ROUTES })
    await sync(index)
    const old = eq(codeBlobs.sha, remote.git('rev-parse', 'HEAD:src/routes.ts'))
    await connection.db.update(codeBlobs).set({ reader: 0 }).where(old)
    await index.start()
    await index.idle()
    expect((await lastJob()).stats).toMatchObject({ parsed: 1 })
  })

  it('wait once for each branch, and a rebuild reads each text once', async () => {
    const index = indexRunner()
    await remote.commit({ 'src/service.ts': SERVICE })
    await sync(index)
    remote.git('branch', 'feature')
    await sync(index, 'feature')
    const seen: string[] = []
    const bus = new EventBus()
    bus.subscribe(({ event }) => seen.push(event.type === 'repo.changed' ? event.action : event.type))
    const other = indexRunner({ bus })
    await other.enqueue(ids.repository, 'rebuild')
    await other.idle()
    const rebuilt = (await jobs()).filter(({ trigger }) => trigger === 'rebuild')
    expect(rebuilt.map(({ branch }) => branch).sort()).toEqual(['feature', 'main'])
    expect(rebuilt.reduce((sum, { stats }) => sum + stats!.parsed, 0)).toBe(1)
    expect(seen).toEqual(['code_indexed', 'code_indexed'])
    const asked = eq(auditLog.action, 'repository.code_index_requested')
    expect(await connection.db.$count(auditLog, and(asked, eq(auditLog.targetId, ids.repository)))).toBe(1)
  })

  it('never fail a sync', async () => {
    await remote.commit({ 'src/service.ts': SERVICE })
    const errors: unknown[] = []
    const syncs = new RepoSyncRunner({ ...deps, onSynced: () => Promise.reject(new Error('index')) })
    runners.push(syncs)
    await syncs.start({ error: (...args: unknown[]) => void errors.push(args) })
    await syncs.enqueue(ids.repository, 'startup')
    await syncs.idle()
    expect(await connection.db.select({ status: repoSyncs.status }).from(repoSyncs)).toEqual([{ status: 'succeeded' }])
    await vi.waitFor(() => expect(errors).toHaveLength(1))
  })
})

describe('search by meaning', () => {
  const ai = () =>
    createAiClient({
      baseUrl: provider.url,
      apiKey: 'key',
      chatModel: 'chat',
      embeddingModel: 'embed',
      contextWindow: null,
    })
  const sent = () => provider.requests.flatMap(({ body }) => body!.input as string[])

  it('sends nothing to the provider before the project says so', async () => {
    await remote.commit({ 'src/service.ts': SERVICE })
    await sync(indexRunner({ ai: ai() }))
    expect(provider.requests).toEqual([])
  })

  it('sends each piece once, with its place and without secrets', async () => {
    const token = `ghp_${'a'.repeat(36)}`
    const index = indexRunner({ ai: ai() })
    await settings({ embeddings: true })
    await remote.commit({ 'src/service.ts': SERVICE, 'notes.md': `Use ${token}\n` })
    await sync(index)
    expect((await lastJob()).stats).toMatchObject({ embedded: 2 })
    expect(sent()).toContain(`src/service.ts\nPaymentService\n${SERVICE.trim()}`)
    expect(sent().join('\n')).not.toContain(token)
    // Reading a file again keeps the vectors of pieces that are the same.
    await index.enqueue(ids.repository, 'rebuild')
    await index.idle()
    expect((await lastJob()).stats).toMatchObject({ parsed: 2, embedded: 0 })
    expect(sent()).toHaveLength(2)
  })

  it('is missing when the provider fails, but the index is there', async () => {
    await settings({ embeddings: true })
    provider.answer((_request, response) => sendJson(response, 500, {}))
    await remote.commit({ 'src/service.ts': SERVICE })
    await sync(indexRunner({ ai: ai() }))
    expect(await lastJob()).toMatchObject({
      status: 'succeeded',
      error: expect.stringContaining('Search by meaning is not complete.'),
    })
    expect(await connection.db.$count(codeChunks)).toBe(1)
  })
})
