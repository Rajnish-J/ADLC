// What the story, task and board tests share: an API on its own database, a project, and people in each role.
import { generateKeyPairSync } from 'node:crypto'
import { DEFAULT_BOARD_COLUMNS, type OrgRole, type ProjectRole } from '@adlc/contracts'
import { asc, eq } from 'drizzle-orm'
import { importJWK, SignJWT } from 'jose'
import { buildApp, type AppOptions } from '../apps/api/src/app.js'
import { createSession, hashSessionId } from '../apps/api/src/auth/sessions.js'
import { createAccessToken } from '../apps/api/src/auth/tokens.js'
import { openDb, type Db } from '../apps/api/src/db/client.js'
import { runMigrations } from '../apps/api/src/db/migrate.js'
import {
  auditLog,
  organizations,
  projectBoards,
  projectMembers,
  projects,
  storyActivity,
  users,
} from '../apps/api/src/db/schema.js'
import { createTestDatabase } from '../apps/api/src/db/testDatabase.js'
import { EventBus, type BusItem } from '../apps/api/src/events/bus.js'
import type { Caller } from '../apps/api/src/projects/service.js'

const ISSUER = 'http://localhost:3000'
const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
const publicKey = { kty: 'OKP', crv: 'Ed25519', kid: 'k', x: x! } as const

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export interface TestApiOptions extends Pick<
  AppOptions,
  | 'ai'
  | 'cipher'
  | 'allowPrivateAi'
  | 'allowPrivateMcp'
  | 'web'
  | 'githubWebhookSecret'
  | 'trustedProxies'
  | 'logger'
  | 'signIn'
> {
  /** The repository syncs, on the database and event bus of the test. */
  repoSync?: (db: Db, bus: EventBus) => AppOptions['repoSync']
  /** The code index, in the same way. */
  codeIndex?: (db: Db, bus: EventBus) => AppOptions['codeIndex']
  orchestrator?: AppOptions['orchestrator']
}

export async function openTestApi({
  ai,
  cipher,
  allowPrivateAi,
  allowPrivateMcp,
  web,
  githubWebhookSecret,
  repoSync,
  codeIndex,
  orchestrator,
  trustedProxies,
  logger,
  signIn,
}: TestApiOptions = {}) {
  const database = await createTestDatabase()
  const connection = openDb(database.url)
  const { db } = connection
  await runMigrations(db)
  const [organization] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
  const orgId = organization!.id
  const bus = new EventBus()
  const events: BusItem[] = []
  bus.subscribe((item) => events.push(item))
  const sync = repoSync?.(db, bus)
  const index = codeIndex?.(db, bus)
  const app = buildApp(
    { db, publicKeys: [publicKey], issuer: ISSUER },
    {
      bus,
      ai: ai ?? null,
      cipher: cipher ?? null,
      allowPrivateAi: allowPrivateAi ?? false,
      allowPrivateMcp: allowPrivateMcp ?? false,
      ...(web ? { web } : {}),
      githubWebhookSecret: githubWebhookSecret ?? null,
      trustedProxies: trustedProxies ?? null,
      ...(signIn ? { signIn } : {}),
      ...(logger === undefined ? {} : { logger }),
      ...(sync ? { repoSync: sync } : {}),
      ...(index ? { codeIndex: index } : {}),
      ...(orchestrator ? { orchestrator } : {}),
    },
  )
  let people = 0

  async function addProject(key: string) {
    const [project] = await db.insert(projects).values({ orgId, key, name: key }).returning()
    await db
      .insert(projectBoards)
      .values({ projectId: project!.id, name: 'Board', isDefault: true, columns: [...DEFAULT_BOARD_COLUMNS] })
    return project!
  }

  async function join(projectId: string, userId: string, role: ProjectRole) {
    await db.insert(projectMembers).values({ projectId, userId, role })
  }

  async function person(role: ProjectRole | null, projectId?: string, orgRole: OrgRole = 'member') {
    const name = `${role ?? orgRole}${++people}`
    const [user] = await db
      .insert(users)
      .values({ orgId, email: `${name}@example.com`, displayName: name, orgRole })
      .returning()
    if (role && projectId) await join(projectId, user!.id, role)
    const actor = { userId: user!.id, orgId, authMethod: 'session' } as const
    const { token } = await createAccessToken(db, actor, { name: 'Test', expiresInDays: 30 })
    const callWith =
      (bearer: string) => (method: Method, path: string, payload?: object, headers?: Record<string, string>) =>
        app.inject({
          method,
          url: `/api/v1${path}`,
          headers: { ...headers, authorization: `Bearer ${bearer}` },
          ...(payload ? { payload } : {}),
        })
    const caller: Caller = {
      me: {
        user: { id: user!.id, email: user!.email, displayName: name, avatarUrl: null, orgRole },
        organization: { id: orgId, name: 'Test', slug: 'test' },
      },
      authMethod: 'session',
    }
    /** Signs in to the web app, for the routes that refuse a personal access token. */
    async function signIn() {
      const sid = hashSessionId(await createSession(db, user!.id))
      const now = Math.floor(Date.now() / 1000)
      const jwt = await new SignJWT({ sub: user!.id, sid })
        .setProtectedHeader({ alg: 'EdDSA', typ: 'adlc+jwt', kid: 'k' })
        .setIssuer(ISSUER)
        .setAudience('adlc-api')
        .setIssuedAt(now)
        .setExpirationTime(now + 300)
        .sign(await importJWK({ ...publicKey, d: d! }, 'EdDSA'))
      return callWith(jwt)
    }
    return { id: user!.id, caller, call: callWith(token), signIn }
  }

  return {
    app,
    db,
    events,
    addProject,
    join,
    person,
    audit: () => db.select().from(auditLog).orderBy(asc(auditLog.id)),
    activity: (storyId: string) =>
      db.select().from(storyActivity).where(eq(storyActivity.storyId, storyId)).orderBy(asc(storyActivity.id)),
    /** Removes the projects and people. The audit log cannot be emptied. */
    async reset() {
      await db.delete(projects)
      await db.delete(users)
      events.length = 0
    },
    async close() {
      await app.close()
      await connection.close()
      await database.drop()
    },
  }
}
