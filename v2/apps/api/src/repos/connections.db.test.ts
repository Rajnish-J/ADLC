import type { Me } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { createCipheriv, randomBytes, generateKeyPairSync } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { auditLog, gitConnections, organizations, projectRepositories, projects, users } from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { CredentialCipher } from './cipher.js'
import { createGitConnection, repositoryToken, type ProviderDeps } from './connections.js'
import { GitHubClient } from './github.js'

const TOKEN = 'github_pat_1234567890abcd'
const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8',
  format: 'pem',
}) as string

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let deps: ProviderDeps
let admin: Me
let member: Me
let repository: typeof projectRepositories.$inferSelect
/** Whether GitHub still knows the installation and accepts the token. */
let installed: boolean
let accepted: boolean
let key: Buffer

/** A value as the first format wrote it, without a binding to its row. */
function legacyEncrypt(plain: string): string {
  const iv = randomBytes(12)
  const legacy = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
  const data = Buffer.concat([legacy.update(plain, 'utf8'), legacy.final()])
  return ['v1', ...[iv, legacy.getAuthTag(), data].map((part) => part.toString('base64'))].join(':')
}

const fakeGitHub = (async (url: string) => {
  const { pathname } = new URL(url)
  const account = { login: 'acme', type: 'Organization' }
  if (pathname === '/user') return accepted ? Response.json(account) : new Response('', { status: 401 })
  if (pathname === '/users/acme') return Response.json(account)
  if (!installed) return new Response('', { status: 404 })
  if (pathname === '/app/installations/7') return Response.json({ account, repository_selection: 'all' })
  return Response.json({ token: 'ghs_minted', expires_at: new Date(Date.now() + 3_600_000).toISOString() })
}) as unknown as typeof fetch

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
  installed = accepted = true
  key = randomBytes(32)
  await db.delete(projects)
  await db.delete(users)
  await db.delete(organizations)
  const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
  const person = async (email: string, orgRole: 'org_admin' | 'member') => {
    const [user] = await db.insert(users).values({ orgId: org!.id, email, displayName: email, orgRole }).returning()
    return { user: { id: user!.id, orgRole }, organization: { id: org!.id } } as Me
  }
  admin = await person('ada@example.com', 'org_admin')
  member = await person('bob@example.com', 'member')
  const [project] = await db.insert(projects).values({ orgId: org!.id, key: 'ONE', name: 'One' }).returning()
  ;[repository] = (await db
    .insert(projectRepositories)
    .values({ projectId: project!.id, owner: 'Acme', name: 'hello' })
    .returning()) as [typeof repository]
  deps = {
    db,
    github: new GitHubClient({ app: { appId: '1', privateKey }, fetch: fakeGitHub }),
    cipher: new CredentialCipher(key.toString('base64')),
  }
})

const as = (me: Me) => ({ me, authMethod: 'session' as const })
const pat = { kind: 'pat', name: 'CI', owner: 'acme', token: TOKEN }
const rows = () => connection.db.select().from(gitConnections)

describe('createGitConnection', () => {
  it('stores a checked token encrypted, and records it without the token', async () => {
    const created = await createGitConnection(deps, as(admin), pat)
    expect(created).toMatchObject({ owner: 'acme', kind: 'pat', credentialHint: 'abcd', account: 'acme' })
    expect(created).not.toHaveProperty('credentialEnc')
    const [row] = await rows()
    expect(row!.credentialEnc).toMatch(/^v2:/)
    expect(row!.credentialEnc).not.toContain(TOKEN)
    const audit = await connection.db.select().from(auditLog).where(eq(auditLog.targetId, created.id))
    expect(audit.map(({ action }) => action)).toEqual(['git_connection.created'])
    expect(JSON.stringify(audit)).not.toContain(TOKEN)
  })

  it('saves nothing when GitHub rejects the token', async () => {
    accepted = false
    await expect(createGitConnection(deps, as(admin), pat)).rejects.toMatchObject({ code: 'token_rejected' })
    expect(await rows()).toEqual([])
  })

  it('is for org admins, and needs the vault for a token', async () => {
    await expect(createGitConnection(deps, as(member), pat)).rejects.toMatchObject({ statusCode: 403 })
    await expect(createGitConnection({ ...deps, cipher: null }, as(admin), pat)).rejects.toMatchObject({
      code: 'repo_vault_not_configured',
    })
    expect(await rows()).toEqual([])
  })

  it('connects an installation once', async () => {
    const input = { kind: 'app_installation', installationId: 7 }
    expect(await createGitConnection(deps, as(admin), input)).toMatchObject({
      owner: 'acme',
      name: 'acme',
      installationId: 7,
      repositorySelection: 'all',
      credentialHint: null,
    })
    await expect(createGitConnection(deps, as(admin), input)).rejects.toMatchObject({ statusCode: 409 })
  })
})

describe('repositoryToken', () => {
  it('is null without a connection', async () => {
    expect(await repositoryToken(deps, repository)).toBeNull()
  })

  it('prefers an installation, unless the repository names a connection', async () => {
    const token = await createGitConnection(deps, as(admin), pat)
    expect(await repositoryToken(deps, repository)).toBe(TOKEN)
    await createGitConnection(deps, as(admin), { kind: 'app_installation', installationId: 7 })
    expect(await repositoryToken(deps, repository)).toBe('ghs_minted')
    expect(await repositoryToken(deps, { ...repository, connectionId: token.id })).toBe(TOKEN)
  })

  it('marks an installation GitHub no longer knows, and uses the next connection', async () => {
    await createGitConnection(deps, as(admin), { kind: 'app_installation', installationId: 7 })
    await createGitConnection(deps, as(admin), pat)
    installed = false
    await expect(repositoryToken(deps, repository)).rejects.toMatchObject({ code: 'installation_not_found' })
    expect((await rows()).filter((row) => row.revokedAt).map((row) => row.kind)).toEqual(['app_installation'])
    expect(await repositoryToken(deps, repository)).toBe(TOKEN)
  })
})

describe('a stored token is bound to its row (#136)', () => {
  it('refuses a token copied onto another connection, and does not use it', async () => {
    const first = await createGitConnection(deps, as(admin), pat)
    const second = await createGitConnection(deps, as(admin), { ...pat, name: 'Other' })
    const [source] = await rows().then((all) => all.filter((row) => row.id === first.id))
    await connection.db
      .update(gitConnections)
      .set({ credentialEnc: source!.credentialEnc })
      .where(eq(gitConnections.id, second.id))

    await expect(repositoryToken(deps, { ...repository, connectionId: second.id })).rejects.toThrow()
    const [copy] = await rows().then((all) => all.filter((row) => row.id === second.id))
    expect(copy!.lastUsedAt).toBeNull()
  })

  it('reads an old token without a binding and writes it again bound', async () => {
    const created = await createGitConnection(deps, as(admin), pat)
    await connection.db.update(gitConnections).set({ credentialEnc: legacyEncrypt(TOKEN) })

    expect(await repositoryToken(deps, repository)).toBe(TOKEN)

    const [row] = await rows()
    expect(row!.id).toBe(created.id)
    expect(row!.credentialEnc).toMatch(/^v2:/)
    expect(await repositoryToken(deps, repository)).toBe(TOKEN)
  })
})
