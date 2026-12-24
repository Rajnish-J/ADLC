import { generateKeyPairSync } from 'node:crypto'
import { ApiErrorSchema, AuditPageSchema, type OrgRole, type ProjectRole } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { importJWK, SignJWT } from 'jose'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { buildApp } from '../app.js'
import { createSession, hashSessionId } from '../auth/sessions.js'
import { createAccessToken } from '../auth/tokens.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { auditLog, organizations, projectMembers, projects, users } from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { recordAudit } from './record.js'

const ISSUER = 'http://localhost:3000'
const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
const publicKey = { kty: 'OKP', crv: 'Ed25519', kid: 'k', x: x! } as const

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let db: ReturnType<typeof openDb>['db']
let app: ReturnType<typeof buildApp>
let orgId: string
let projectId: string

beforeAll(async () => {
  database = await createTestDatabase()
  connection = openDb(database.url)
  db = connection.db
  await runMigrations(db)
  const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
  orgId = org!.id
  app = buildApp({ db, publicKeys: [publicKey], issuer: ISSUER })
})
afterAll(async () => {
  await app?.close()
  await connection?.close()
  await database?.drop()
})
// Entries are never deleted, so each test has a project of its own.
beforeEach(async () => {
  await db.delete(projects)
  await db.delete(users)
  projectId = await newProject('DEMO')
})

async function newProject(key: string) {
  const [project] = await db.insert(projects).values({ orgId, key, name: key }).returning()
  return project!.id
}

async function person(role: ProjectRole | null, orgRole: OrgRole = 'member', name = 'ada') {
  const [user] = await db
    .insert(users)
    .values({ orgId, email: `${name}@example.com`, displayName: name, orgRole })
    .returning()
  const userId = user!.id
  if (role) await db.insert(projectMembers).values({ projectId, userId, role })
  const { token } = await createAccessToken(
    db,
    { userId, orgId, authMethod: 'session' },
    { name: 'Test', expiresInDays: 30 },
  )
  return { userId, bearer: `Bearer ${token}` }
}

async function sessionBearer(userId: string) {
  const jwt = await new SignJWT({ sub: userId, sid: hashSessionId(await createSession(db, userId)) })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'adlc+jwt', kid: 'k' })
    .setIssuer(ISSUER)
    .setAudience('adlc-api')
    .setIssuedAt()
    .setExpirationTime('60s')
    .sign(await importJWK({ ...publicKey, d: d! }, 'EdDSA'))
  return `Bearer ${jwt}`
}

const get = (bearer: string, query = '', key = 'DEMO') =>
  app.inject({ url: `/api/v1/projects/${key}/audit${query}`, headers: { authorization: bearer } })
async function page(bearer: string, query = '') {
  const response = await get(bearer, query)
  expect(response.statusCode).toBe(200)
  return AuditPageSchema.parse(response.json())
}

const entry = (targetId: string, changes: Partial<typeof auditLog.$inferInsert> = {}) => ({
  orgId,
  projectId,
  action: 'story.updated',
  targetType: 'story',
  targetId,
  client: 'web' as const,
  ...changes,
})

it.each<[ProjectRole | null, OrgRole, number]>([
  [null, 'org_admin', 200],
  ['owner', 'member', 200],
  ['lead', 'member', 200],
  ['developer', 'member', 403],
  ['viewer', 'member', 403],
  [null, 'member', 404],
])('role %s, org role %s: reading the log answers %i', async (role, orgRole, status) => {
  await recordAudit(db, entry('1'))
  const { bearer } = await person(role, orgRole)
  const response = await get(bearer)
  expect(response.statusCode).toBe(status)
  if (status === 200) expect(AuditPageSchema.parse(response.json()).entries).toHaveLength(1)
  else expect(ApiErrorSchema.strict().parse(response.json()).error).toBe(status === 403 ? 'forbidden' : 'not_found')
})

it('refuses callers who are not signed in, unknown projects and bad filters', async () => {
  const { bearer } = await person('owner')
  expect((await app.inject({ url: '/api/v1/projects/DEMO/audit' })).statusCode).toBe(401)
  expect((await get(bearer, '', 'NOPE')).statusCode).toBe(404)
  for (const query of ['limit=0', 'limit=101', 'limit=x', 'before=0', 'actorId=ada', 'action=', 'nope=1']) {
    expect([query, (await get(bearer, `?${query}`)).statusCode]).toEqual([query, 400])
  }
})

it('shows a project change with who made it, what changed and from which client', async () => {
  const { userId, bearer } = await person('owner')
  const session = await sessionBearer(userId)
  const changes: [name: string, bearer: string, client?: string][] = [
    ['From a token', bearer],
    ['From the extension', bearer, 'extension'],
    ['From an unknown client', bearer, 'web'],
    // Only the web app has sessions, whatever a request says.
    ['From the web', session, 'extension'],
  ]
  for (const [name, authorization, client] of changes) {
    const headers = { authorization, ...(client ? { 'x-adlc-client': client } : {}) }
    const response = await app.inject({ method: 'PATCH', url: '/api/v1/projects/DEMO', headers, payload: { name } })
    expect(response.statusCode).toBe(200)
  }

  const { entries, actors, nextCursor } = await page(bearer)
  expect(entries.map(({ after, client }) => [after!.name, client])).toEqual([
    ['From the web', 'web'],
    ['From an unknown client', 'api'],
    ['From the extension', 'extension'],
    ['From a token', 'api'],
  ])
  expect(entries.at(-1)).toMatchObject({
    orgId,
    projectId,
    actorId: userId,
    action: 'project.updated',
    targetType: 'project',
    targetId: projectId,
    before: { name: 'DEMO' },
  })
  expect(actors).toEqual([{ id: userId, displayName: 'ada' }])
  expect(nextCursor).toBeNull()
})

it('records the extension when it signs itself out', async () => {
  const { userId, bearer } = await person('viewer')
  const headers = { authorization: bearer, 'x-adlc-client': 'extension' }
  expect((await app.inject({ method: 'DELETE', url: '/api/v1/tokens/current', headers })).statusCode).toBe(204)
  const entries = await db.select().from(auditLog).where(eq(auditLog.actorId, userId)).orderBy(auditLog.id)
  expect(entries.at(-1)).toMatchObject({ action: 'token.revoked', client: 'extension' })
})

it('pages from new to old without gaps or repeats, also when entries share a time', async () => {
  const { bearer } = await person('lead')
  const sameTime = new Date('2026-01-02T00:00:00Z')
  // The oldest entry has the highest id, so the order cannot come from the id alone.
  await db
    .insert(auditLog)
    .values([
      ...['1', '2', '3', '4'].map((id) => entry(id, { createdAt: sameTime })),
      entry('0', { createdAt: new Date('2026-01-01T00:00:00Z') }),
    ])

  const seen: string[][] = []
  let query = '?limit=2'
  for (;;) {
    const { entries, nextCursor } = await page(bearer, query)
    seen.push(entries.map(({ targetId }) => targetId))
    if (nextCursor === null) break
    query = `?limit=2&before=${nextCursor}`
  }
  expect(seen).toEqual([['4', '3'], ['2', '1'], ['0']])
  // A full last page has no next one.
  expect((await page(bearer, '?limit=5')).nextCursor).toBeNull()
})

it('keeps to the project, also when the cursor belongs to another one', async () => {
  const { bearer } = await person('owner')
  const otherId = await newProject('OTHER')
  await recordAudit(db, entry('mine'))
  await recordAudit(db, entry('theirs', { projectId: otherId }))
  await recordAudit(db, entry('nowhere', { projectId: null }))
  expect((await page(bearer)).entries.map(({ targetId }) => targetId)).toEqual(['mine'])

  const [theirs] = await db.select().from(auditLog).where(eq(auditLog.projectId, otherId))
  expect(await page(bearer, `?before=${theirs!.id}`)).toEqual({ entries: [], actors: [], nextCursor: null })
})

it('filters by action, actor and target type, and names only people who still exist', async () => {
  const ada = await person('owner')
  const bo = await person('developer', 'member', 'bo')
  const gone = await person(null, 'member', 'gone')
  await db
    .insert(auditLog)
    .values([
      entry('1', { actorId: ada.userId, action: 'story.created' }),
      entry('2', { actorId: bo.userId }),
      entry('3', { actorId: gone.userId, targetType: 'run' }),
      entry('4'),
    ])
  await db.delete(users).where(eq(users.id, gone.userId))

  const ids = async (query: string) => (await page(ada.bearer, query)).entries.map(({ targetId }) => targetId)
  expect(await ids('?action=story.created')).toEqual(['1'])
  expect(await ids(`?actorId=${bo.userId}`)).toEqual(['2'])
  expect(await ids('?targetType=run')).toEqual(['3'])
  expect(await ids(`?actorId=${bo.userId}&action=story.created`)).toEqual([])

  const { entries, actors } = await page(ada.bearer)
  expect(entries.map(({ actorId }) => actorId)).toEqual([null, gone.userId, bo.userId, ada.userId])
  expect(actors.map(({ displayName }) => displayName).sort()).toEqual(['ada', 'bo'])
})
