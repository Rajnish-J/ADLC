import { and, asc, eq } from 'drizzle-orm'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import {
  auditLog,
  organizations,
  projectRepositories,
  projects,
  repoBlobs,
  repoBranches,
  repoFileDrafts,
  repoFiles,
  repoSyncs,
  users,
} from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { EventBus } from '../events/bus.js'
import { GitHubClient } from './github.js'
import { RepoSyncRunner, type RunnerDeps } from './jobs.js'
import { NO_BLOB_SHA, type SyncDeps } from './sync.js'
import { createTestRepository } from './testRepository.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let remote: Awaited<ReturnType<typeof createTestRepository>>
let workDir: string
let deps: SyncDeps
let ids: { repository: string; user: string }
let runners: RepoSyncRunner[]

// Each test runs git several times, which is slow on Windows.
vi.setConfig({ testTimeout: 30_000 })

beforeAll(async () => {
  database = await createTestDatabase()
  connection = openDb(database.url)
  await runMigrations(connection.db)
})
afterAll(async () => {
  await connection?.close()
  await database?.drop()
})

beforeEach(async () => {
  const { db } = connection
  await db.delete(projects)
  await db.delete(users)
  await db.delete(organizations)
  const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
  const [project] = await db.insert(projects).values({ orgId: org!.id, key: 'ONE', name: 'One' }).returning()
  const [user] = await db
    .insert(users)
    .values({ orgId: org!.id, email: 'ada@example.com', displayName: 'Ada' })
    .returning()
  const [repository] = await db
    .insert(projectRepositories)
    .values({ projectId: project!.id, owner: 'octocat', name: 'hello' })
    .returning()
  ids = { repository: repository!.id, user: user!.id }
  remote = await createTestRepository()
  workDir = await mkdtemp(join(tmpdir(), 'adlc-work-'))
  deps = { db, github: new GitHubClient(), cipher: null, remoteUrl: () => remote.url, workDir }
  runners = []
})
afterEach(async () => {
  await Promise.all(runners.map((runner) => runner.stop()))
  await remote?.remove()
  await rm(workDir, { recursive: true, force: true })
})

function runner(overrides: Partial<RunnerDeps> = {}): RepoSyncRunner {
  const created = new RepoSyncRunner({ ...deps, ...overrides })
  runners.push(created)
  return created
}

async function sync(branch: string | null = null, overrides: Partial<RunnerDeps> = {}) {
  const jobs = runner(overrides)
  const { id } = await jobs.enqueue(ids.repository, 'manual', { branch, requestedById: ids.user, client: 'web' })
  await jobs.idle()
  const [row] = await connection.db.select().from(repoSyncs).where(eq(repoSyncs.id, id))
  return row!
}

const repository = async () => (await connection.db.select().from(projectRepositories))[0]!
const branch = async (name: string) =>
  (await connection.db.select().from(repoBranches).where(eq(repoBranches.name, name)))[0]
const files = async (name: string) =>
  connection.db
    .select({ path: repoFiles.path, type: repoFiles.type, status: repoFiles.status })
    .from(repoFiles)
    .where(eq(repoFiles.branchId, (await branch(name))!.id))
    .orderBy(asc(repoFiles.path))
const blobs = async () => (await connection.db.select().from(repoBlobs)).map(({ content }) => content).sort()

describe('a full sync', () => {
  it('mirrors the default branch and stores only what may be stored', async () => {
    await remote.commit({
      '.gitignore': '*.log\n',
      'app/.gitignore': 'out/\n',
      'app/main.ts': 'main',
      'app/out/bundle.js': 'built',
      'debug.log': 'noise',
      'node_modules/x/index.js': 'dependency',
      '.env': 'PASSWORD=1',
      'logo.png': Buffer.from([0, 1, 2]),
      'latin1.txt': Buffer.from([0xe9, 0x0a]),
      'big.txt': 'x'.repeat(1024 * 1024 + 1),
    })
    const tip = remote.git('rev-parse', 'HEAD')
    remote.git('update-index', '--add', '--cacheinfo', `120000,${remote.git('rev-parse', 'HEAD:app/main.ts')},link`)
    remote.git('update-index', '--add', '--cacheinfo', `160000,${tip},vendored`)
    remote.git('commit', '--quiet', '-m', 'link and submodule')

    const row = await sync()
    expect(row).toMatchObject({ status: 'succeeded', error: null })
    expect(Object.fromEntries((await files('main')).map((file) => [file.path, file.status]))).toEqual({
      '.env': 'secret',
      '.gitignore': 'stored',
      app: null,
      'app/.gitignore': 'stored',
      'app/main.ts': 'stored',
      'big.txt': 'too_large',
      'latin1.txt': 'non_utf8',
      link: 'symlink',
      'logo.png': 'binary',
      vendored: 'submodule',
    })
    expect(await blobs()).toEqual(['*.log\n', 'main', 'out/\n'])
    expect(row.stats!.branches[0]).toMatchObject({ name: 'main', files: 9, stored: 3, added: 9, ignored: 3 })
    expect(await repository()).toMatchObject({ status: 'ready', defaultBranch: 'main', lastError: null })
    expect(await branch('main')).toMatchObject({ isDefault: true, commitAuthor: 'Ada', fileCount: 9 })
    expect(await readdir(workDir)).toEqual([])
    const audit = await connection.db.select().from(auditLog).orderBy(asc(auditLog.id))
    expect(audit.map(({ action }) => action)).toEqual(['repository.sync_requested', 'repository.synced'])
  })

  it('keeps one blob for a file that branches share, and drops it with the last use', async () => {
    await remote.commit({ 'shared.txt': 'same', 'only-main.txt': 'main' })
    remote.git('switch', '--quiet', '-c', 'feature')
    await remote.commit({ 'only-feature.txt': 'feature', 'copy.txt': 'same' })
    remote.git('switch', '--quiet', 'main')

    await sync()
    // A branch nobody opened is listed without files.
    expect(await branch('feature')).toMatchObject({ indexedSha: null, fileCount: 0 })
    await sync('feature')
    expect(await blobs()).toEqual(['feature', 'main', 'same'])

    remote.git('branch', '--quiet', '-D', 'feature')
    await sync()
    expect(await branch('feature')).toBeUndefined()
    expect(await blobs()).toEqual(['main', 'same'])
  })

  it('does not keep the text of a file that only a secret name still holds', async () => {
    await remote.commit({ 'notes.txt': 'shared text', '.env': 'shared text' })
    await sync()
    expect(await blobs()).toEqual(['shared text'])
    await remote.commit({ 'notes.txt': null })
    await sync()
    expect(await blobs()).toEqual([])
  })

  it('flags a draft whose file moved on, and keeps the draft', async () => {
    await remote.commit({ 'a.txt': 'one', 'b.txt': 'two', 'c.txt': 'three' })
    await sync()
    const base = (path: string) => remote.git('rev-parse', `main:${path}`)
    await connection.db.insert(repoFileDrafts).values(
      ['a.txt', 'b.txt', 'c.txt'].map((path) => ({
        repositoryId: ids.repository,
        branch: 'main',
        path,
        userId: ids.user,
        baseBlobSha: base(path),
        content: 'edit',
      })),
    )
    const original = base('a.txt')
    await remote.commit({ 'a.txt': 'changed', 'b.txt': null })
    await sync()

    const drafts = await connection.db.select().from(repoFileDrafts).orderBy(asc(repoFileDrafts.path))
    expect(drafts.map(({ conflictBlobSha }) => conflictBlobSha)).toEqual([base('a.txt'), NO_BLOB_SHA, null])
    expect(drafts.map(({ content }) => content)).toEqual(['edit', 'edit', 'edit'])
    // What the edit started from is kept for the diff.
    const [kept] = await connection.db
      .select()
      .from(repoBlobs)
      .where(and(eq(repoBlobs.repositoryId, ids.repository), eq(repoBlobs.sha, original)))
    expect(kept?.content).toBe('one')
  })
})

describe('a sync that fails', () => {
  it('refuses a branch over the file limit', async () => {
    await remote.commit({ 'a.txt': 'a', 'b.txt': 'b', 'c.txt': 'c' })
    const row = await sync(null, { maxFiles: 2 })
    expect(row).toMatchObject({ status: 'failed', error: expect.stringContaining('The limit is 2.') })
    expect(await repository()).toMatchObject({ status: 'failed', lastError: row.error })
    expect(await blobs()).toEqual([])
    expect(await readdir(workDir)).toEqual([])
  })

  it('says why, without details of the server', async () => {
    const row = await sync(null, { remoteUrl: () => `${remote.url}-missing` })
    expect(row.error).toBe('The repository was not found, or the connection does not reach it.')
  })

  it('leaves the repository alone when only a branch is missing', async () => {
    await remote.commit({ 'a.txt': 'a' })
    await sync()
    expect(await sync('nope')).toMatchObject({ status: 'failed' })
    expect(await repository()).toMatchObject({ status: 'ready', lastError: null })
  })
})

it('keeps the result of a sync when its event cannot be published', async () => {
  await remote.commit({ 'README.md': 'hello\n' })
  const bus = new EventBus()
  bus.publish = () => {
    throw new Error('no listener')
  }

  expect(await sync(null, { bus })).toMatchObject({ status: 'succeeded', error: null })
  expect(await repository()).toMatchObject({ status: 'ready', lastError: null })
})

describe('the queue', () => {
  it('reuses a waiting job, and runs what was left when the API starts again', async () => {
    await remote.commit({ 'a.txt': 'a' })
    const stopped = runner()
    await stopped.stop()
    const first = await stopped.enqueue(ids.repository, 'link')
    expect((await stopped.enqueue(ids.repository, 'manual')).id).toBe(first.id)
    const interrupted = await stopped.enqueue(ids.repository, 'branch', { branch: 'main' })
    await connection.db.update(repoSyncs).set({ status: 'running' }).where(eq(repoSyncs.id, interrupted.id))

    const restarted = runner()
    await restarted.start()
    await restarted.idle()
    const rows = await connection.db.select().from(repoSyncs)
    expect(rows.map(({ status }) => status)).toEqual(['succeeded', 'succeeded'])
  })

  it('refuses an unknown repository', async () => {
    await expect(runner().enqueue(ids.user, 'manual')).rejects.toMatchObject({ statusCode: 404 })
  })
})
