import { count, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { withDb, type Db } from './client.js'
import { runMigrations } from './migrate.js'
import {
  gitConnections,
  githubUserTokens,
  organizations,
  projectRepositories,
  projects,
  repoBlobs,
  repoBranches,
  repoFileDrafts,
  repoFiles,
  repoSyncs,
  users,
} from './schema.js'
import { createTestDatabase } from './testDatabase.js'

const TABLES = [projectRepositories, repoBranches, repoBlobs, repoFiles, repoFileDrafts, repoSyncs]
const SHA = { a: 'a'.repeat(40), b: 'b'.repeat(40), c: 'c'.repeat(40) }

let database: Awaited<ReturnType<typeof createTestDatabase>>
let ids: { org: string; project: string; otherProject: string; user: string; repository: string; branch: string }

const run = <T>(work: (db: Db) => Promise<T>) => withDb(database.url, work)
const violates = (constraint: string) => ({ cause: { constraint } })
const counts = (db: Db) =>
  Promise.all(TABLES.map(async (table) => (await db.select({ rows: count() }).from(table))[0]!.rows))

beforeAll(async () => {
  database = await createTestDatabase()
  await run(runMigrations)
})
afterAll(() => database?.drop())

// Every test starts with two projects. The first has a repository with a main branch that holds one file.
beforeEach(async () => {
  ids = await run(async (db) => {
    await db.delete(projects)
    await db.delete(users)
    await db.delete(organizations)
    const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
    const [project, otherProject] = await db
      .insert(projects)
      .values([
        { orgId: org!.id, key: 'ONE', name: 'One' },
        { orgId: org!.id, key: 'TWO', name: 'Two' },
      ])
      .returning()
    const [user] = await db
      .insert(users)
      .values({ orgId: org!.id, email: 'ada@example.com', displayName: 'Ada' })
      .returning()
    const [repository] = await db
      .insert(projectRepositories)
      .values({ projectId: project!.id, owner: 'octocat', name: 'hello', createdById: user!.id })
      .returning()
    const [branch] = await db
      .insert(repoBranches)
      .values({ repositoryId: repository!.id, name: 'main', remoteSha: SHA.a, indexedSha: SHA.a, isDefault: true })
      .returning()
    await db.insert(repoBlobs).values({ repositoryId: repository!.id, sha: SHA.b, size: 5, content: 'Hello' })
    await db.insert(repoFiles).values([
      { branchId: branch!.id, path: 'docs', dir: '', name: 'docs', type: 'dir', mode: '040000' },
      {
        branchId: branch!.id,
        path: 'docs/README.md',
        dir: 'docs',
        name: 'README.md',
        type: 'file',
        mode: '100644',
        blobSha: SHA.b,
        size: 5,
        status: 'stored',
      },
    ])
    return {
      org: org!.id,
      project: project!.id,
      otherProject: otherProject!.id,
      user: user!.id,
      repository: repository!.id,
      branch: branch!.id,
    }
  })
})

const connection = (values: Partial<typeof gitConnections.$inferInsert> = {}) =>
  run((db) =>
    db
      .insert(gitConnections)
      .values({
        orgId: ids.org,
        kind: 'pat',
        owner: 'octo-org',
        name: 'Ops',
        credentialEnc: 'v1:iv:tag:ciphertext',
        credentialHint: '6789',
        ...values,
      })
      .returning(),
  )

const installation = (values: Partial<typeof gitConnections.$inferInsert> = {}) =>
  connection({
    kind: 'app_installation',
    installationId: 42,
    accountType: 'organization',
    repositorySelection: 'selected',
    credentialEnc: null,
    credentialHint: null,
    ...values,
  })

describe('git_connections', () => {
  it('are GitHub App installations or tokens, each for one owner', async () => {
    const [app] = await installation()
    const [pat] = await connection()
    expect(app).toMatchObject({ provider: 'github', kind: 'app_installation', owner: 'octo-org', installationId: 42 })
    expect(app).toMatchObject({ credentialEnc: null, revokedAt: null })
    expect(pat).toMatchObject({ provider: 'github', kind: 'pat', owner: 'octo-org', installationId: null })
    await expect(connection({ owner: null as unknown as string })).rejects.toMatchObject({
      cause: { message: expect.stringContaining('null value in column "owner"') },
    })
  })

  it('refuse any provider but GitHub', async () => {
    await expect(
      run((db) =>
        db.execute(sql`insert into git_connections (org_id, provider, kind, owner, name, credential_enc, credential_hint)
          values (${ids.org}, 'azure-repos', 'pat', 'octo-org', 'Azure', 'v1:x', '1234')`),
      ),
    ).rejects.toMatchObject({
      cause: { message: expect.stringContaining('invalid input value for enum git_provider') },
    })
  })

  it('store only encrypted tokens', async () => {
    await expect(connection({ credentialEnc: 'ghp_plaintexttoken' })).rejects.toMatchObject(
      violates('git_connections_credential_encrypted'),
    )
    await expect(connection({ credentialHint: 'ghp_plaintexttoken' })).rejects.toMatchObject(
      violates('git_connections_credential_hint_short'),
    )
    await expect(connection({ credentialHint: '' })).rejects.toMatchObject(
      violates('git_connections_credential_hint_short'),
    )
  })

  it('hold a token for a token connection, and nothing of an installation', async () => {
    await expect(connection({ credentialEnc: null })).rejects.toMatchObject(violates('git_connections_pat_fields'))
    await expect(connection({ credentialHint: null })).rejects.toMatchObject(violates('git_connections_pat_fields'))
    await expect(connection({ installationId: 42 })).rejects.toMatchObject(violates('git_connections_pat_fields'))
    await expect(connection({ repositorySelection: 'all' })).rejects.toMatchObject(
      violates('git_connections_pat_fields'),
    )
  })

  it('hold the installation and no secret for an installation', async () => {
    const fields = 'git_connections_installation_fields'
    await expect(installation({ installationId: null })).rejects.toMatchObject(violates(fields))
    await expect(installation({ accountType: null })).rejects.toMatchObject(violates(fields))
    await expect(installation({ repositorySelection: null })).rejects.toMatchObject(violates(fields))
    await expect(installation({ credentialEnc: 'v1:x', credentialHint: '6789' })).rejects.toMatchObject(
      violates(fields),
    )
    await expect(installation({ expiresAt: new Date() })).rejects.toMatchObject(violates(fields))
    await expect(installation({ installationId: 0 })).rejects.toMatchObject(
      violates('git_connections_installation_id_positive'),
    )
  })

  it('link an installation once per organization', async () => {
    await installation()
    await expect(installation({ name: 'Again' })).rejects.toMatchObject(
      violates('git_connections_org_id_installation_id_unique'),
    )
    const [other] = await installation({ installationId: 43, owner: 'octocat', accountType: 'user' })
    expect(other).toMatchObject({ installationId: 43, accountType: 'user' })
  })

  it('leave a repository without its connection when the connection is deleted, and go with their organization', async () => {
    const [created] = await connection()
    const repository = await run(async (db) => {
      await db
        .update(projectRepositories)
        .set({ connectionId: created!.id })
        .where(eq(projectRepositories.id, ids.repository))
      await db.delete(gitConnections).where(eq(gitConnections.id, created!.id))
      return (await db.select().from(projectRepositories).where(eq(projectRepositories.id, ids.repository)))[0]!
    })
    expect(repository.connectionId).toBeNull()

    await connection()
    const left = await run(async (db) => {
      await db.delete(projects)
      await db.delete(users)
      await db.delete(organizations)
      return db.select().from(gitConnections)
    })
    expect(left).toEqual([])
  })
})

describe('github_user_tokens', () => {
  const token = (values: Partial<typeof githubUserTokens.$inferInsert> = {}) =>
    run((db) =>
      db
        .insert(githubUserTokens)
        .values({
          userId: ids.user,
          githubAccountId: '583231',
          refreshTokenEnc: 'v1:iv:tag:ciphertext',
          refreshExpiresAt: new Date(Date.now() + 1000),
          ...values,
        })
        .returning(),
    )

  it('keep one encrypted refresh token per user', async () => {
    const [stored] = await token()
    expect(stored).toMatchObject({ userId: ids.user, githubAccountId: '583231' })
    await expect(token()).rejects.toMatchObject(violates('github_user_tokens_pkey'))
  })

  it('store only ciphertext', async () => {
    await expect(token({ refreshTokenEnc: 'ghr_plaintexttoken' })).rejects.toMatchObject(
      violates('github_user_tokens_refresh_token_encrypted'),
    )
    await expect(
      token({ kind: 'pat', login: 'ada', refreshTokenEnc: null, tokenEnc: 'github_pat_plain', tokenHint: 'lain' }),
    ).rejects.toMatchObject(violates('github_user_tokens_token_encrypted'))
  })

  it('hold what belongs to their kind, and nothing of the other', async () => {
    const pat = { kind: 'pat', login: 'ada', refreshTokenEnc: null, tokenEnc: 'v2:x', tokenHint: 'WXYZ' } as const
    for (const wrong of [
      { refreshTokenEnc: null },
      { tokenEnc: 'v2:x' },
      { ...pat, tokenEnc: null },
      { ...pat, login: null },
      { ...pat, refreshTokenEnc: 'v2:x' },
    ]) {
      await expect(token(wrong)).rejects.toMatchObject(violates('github_user_tokens_kind_fields'))
    }
    expect(await token(pat)).toHaveLength(1)
  })

  it('go with their user', async () => {
    await token()
    const left = await run(async (db) => {
      await db.delete(users).where(eq(users.id, ids.user))
      return db.select().from(githubUserTokens)
    })
    expect(left).toEqual([])
  })
})

describe('project_repositories', () => {
  it('start queued and follow the default branch of GitHub', async () => {
    const [repository] = await run((db) =>
      db.select().from(projectRepositories).where(eq(projectRepositories.id, ids.repository)),
    )
    expect(repository).toMatchObject({ provider: 'github', status: 'queued', defaultBranchPinned: false })
  })

  it('allow one repository per project', async () => {
    const link = (projectId: string) =>
      run((db) => db.insert(projectRepositories).values({ projectId, owner: 'octocat', name: 'other' }))
    await expect(link(ids.project)).rejects.toMatchObject(violates('project_repositories_project_id_unique'))
    await link(ids.otherProject)
  })

  it('refuse any provider but GitHub', async () => {
    await expect(
      run((db) =>
        db.execute(sql`insert into project_repositories (project_id, provider, owner, name)
          values (${ids.otherProject}, 'azure-repos', 'org', 'repo')`),
      ),
    ).rejects.toMatchObject({
      cause: { message: expect.stringContaining('invalid input value for enum git_provider') },
    })
  })

  it('keep their mirror when the user who linked them is deleted', async () => {
    const [repository] = await run(async (db) => {
      await db.delete(users)
      return db.select().from(projectRepositories)
    })
    expect(repository!.createdById).toBeNull()
  })
})

describe('repo_branches and repo_files', () => {
  it('allow each branch name once per repository', async () => {
    await expect(
      run((db) => db.insert(repoBranches).values({ repositoryId: ids.repository, name: 'main', remoteSha: SHA.c })),
    ).rejects.toMatchObject(violates('repo_branches_repository_id_name_unique'))
  })

  it('list a binary file with its size but store no content for it', async () => {
    const file = {
      branchId: ids.branch,
      path: 'logo.png',
      dir: '',
      name: 'logo.png',
      type: 'file',
      mode: '100644',
      blobSha: SHA.c,
      size: 2048,
      status: 'binary',
    } as const
    const rows = await run(async (db) => {
      await db.insert(repoFiles).values(file)
      return db
        .select({ path: repoFiles.path, size: repoFiles.size, content: repoBlobs.content })
        .from(repoFiles)
        .leftJoin(
          repoBlobs,
          sql`${repoBlobs.repositoryId} = ${ids.repository} and ${repoBlobs.sha} = ${repoFiles.blobSha}`,
        )
        .where(eq(repoFiles.type, 'file'))
        .orderBy(repoFiles.path)
    })
    expect(rows).toEqual([
      { path: 'docs/README.md', size: 5, content: 'Hello' },
      { path: 'logo.png', size: 2048, content: null },
    ])
  })

  it('refuse a folder with a blob or status, and a file without them', async () => {
    const entry = { branchId: ids.branch, dir: '', mode: '100644' }
    const insert = (values: Omit<typeof repoFiles.$inferInsert, 'branchId' | 'dir' | 'mode'>) =>
      run((db) => db.insert(repoFiles).values({ ...entry, ...values }))
    await expect(insert({ path: 'a', name: 'a', type: 'dir', blobSha: SHA.a })).rejects.toMatchObject(
      violates('repo_files_only_files_have_blob'),
    )
    await expect(insert({ path: 'b', name: 'b', type: 'file', status: 'stored' })).rejects.toMatchObject(
      violates('repo_files_only_files_have_blob'),
    )
    await expect(insert({ path: 'c', name: 'c', type: 'file', blobSha: SHA.a })).rejects.toMatchObject(
      violates('repo_files_only_files_have_status'),
    )
  })

  it('share one blob between branches that hold the same file', async () => {
    const blobs = await run(async (db) => {
      const [branch] = await db
        .insert(repoBranches)
        .values({ repositoryId: ids.repository, name: 'dev', remoteSha: SHA.c })
        .returning()
      await db.insert(repoFiles).values({
        branchId: branch!.id,
        path: 'README.md',
        dir: '',
        name: 'README.md',
        type: 'file',
        mode: '100644',
        blobSha: SHA.b,
        size: 5,
        status: 'stored',
      })
      await db
        .insert(repoBlobs)
        .values({ repositoryId: ids.repository, sha: SHA.b, size: 5, content: 'Hello' })
        .onConflictDoNothing()
      return db.select({ rows: count() }).from(repoBlobs)
    })
    expect(blobs).toEqual([{ rows: 1 }])
  })
})

describe('repo_file_drafts', () => {
  const draft = () => ({
    repositoryId: ids.repository,
    branch: 'main',
    path: 'docs/README.md',
    userId: ids.user,
    baseBlobSha: SHA.b,
    content: 'Hello, world',
  })

  it('keep one draft per person, file and branch, against its base blob', async () => {
    const [saved] = await run((db) => db.insert(repoFileDrafts).values(draft()).returning())
    expect(saved).toMatchObject({ baseBlobSha: SHA.b, conflictBlobSha: null })
    await expect(run((db) => db.insert(repoFileDrafts).values(draft()))).rejects.toMatchObject(
      violates('repo_file_drafts_repository_id_branch_path_user_id_unique'),
    )
    await run((db) => db.insert(repoFileDrafts).values({ ...draft(), branch: 'dev' }))
  })

  it('record the blob the branch moved on to as a conflict, never the base itself', async () => {
    const [saved] = await run((db) => db.insert(repoFileDrafts).values(draft()).returning())
    const [flagged] = await run((db) =>
      db.update(repoFileDrafts).set({ conflictBlobSha: SHA.c }).where(eq(repoFileDrafts.id, saved!.id)).returning(),
    )
    expect(flagged).toMatchObject({ baseBlobSha: SHA.b, conflictBlobSha: SHA.c })
    await expect(
      run((db) => db.update(repoFileDrafts).set({ conflictBlobSha: SHA.b }).where(eq(repoFileDrafts.id, saved!.id))),
    ).rejects.toMatchObject(violates('repo_file_drafts_conflict_differs'))
  })

  it('are deleted with their author', async () => {
    await run((db) => db.insert(repoFileDrafts).values(draft()))
    const left = await run(async (db) => {
      await db.delete(users)
      return db.select().from(repoFileDrafts)
    })
    expect(left).toEqual([])
  })
})

describe('repo_syncs', () => {
  it('start queued, and use the queue index to find open syncs', async () => {
    const [sync] = await run((db) =>
      db
        .insert(repoSyncs)
        .values({ repositoryId: ids.repository, trigger: 'link', requestedById: ids.user })
        .returning(),
    )
    expect(sync).toMatchObject({ status: 'queued', branch: null, stats: null })

    const plan = await run((db) =>
      db.transaction(async (tx) => {
        await tx.execute(sql`set local enable_seqscan = off`)
        const { rows } = await tx.execute<{ 'QUERY PLAN': string }>(
          sql`explain select id from repo_syncs where status in ('queued', 'running') order by created_at limit 1`,
        )
        return rows.map((row) => row['QUERY PLAN']).join('\n')
      }),
    )
    expect(plan).toContain('repo_syncs_open_idx')
  })
})

describe('deleting', () => {
  it('a project removes its whole mirror, and leaves other projects alone', async () => {
    const after = await run(async (db) => {
      await db.insert(repoFileDrafts).values({
        repositoryId: ids.repository,
        branch: 'main',
        path: 'docs/README.md',
        userId: ids.user,
        baseBlobSha: SHA.b,
        content: 'x',
      })
      await db.insert(repoSyncs).values({ repositoryId: ids.repository, trigger: 'manual' })
      expect(await counts(db)).toEqual([1, 1, 1, 2, 1, 1])
      await db.insert(projectRepositories).values({ projectId: ids.otherProject, owner: 'octocat', name: 'other' })
      await db.delete(projects).where(eq(projects.id, ids.project))
      return counts(db)
    })
    expect(after).toEqual([1, 0, 0, 0, 0, 0])
  })

  it('a branch removes its files but keeps the shared blobs', async () => {
    const after = await run(async (db) => {
      await db.delete(repoBranches).where(eq(repoBranches.id, ids.branch))
      return counts(db)
    })
    expect(after).toEqual([1, 0, 1, 0, 0, 0])
  })
})
