import { generateKeyPairSync } from 'node:crypto'
import { API_BASE_PATH, PlatformEventSchema, type OrgRole, type PlatformEvent, type ProjectRole } from '@adlc/contracts'
import { eq, sql } from 'drizzle-orm'
import { importJWK, SignJWT } from 'jose'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { buildApp } from '../app.js'
import { createSession, hashSessionId, revokeSession } from '../auth/sessions.js'
import { createAccessToken, revokeUserAccessTokens } from '../auth/tokens.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { organizations, projectMembers, projects, sessions, users } from '../db/schema.js'
import { seed } from '../db/seed.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { EventBus, type BusItem } from './bus.js'

const ISSUER = 'http://localhost:3000'
const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
const publicKey = { kty: 'OKP', crv: 'Ed25519', kid: 'k', x: x! } as const
const READY = { type: 'ready' }

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let db: ReturnType<typeof openDb>['db']
let bus: EventBus
let app: ReturnType<typeof buildApp>
let url: string
let orgId: string
let otherOrgId: string
let projectId: string
let streams: Stream[]
let people = 0

beforeAll(async () => {
  database = await createTestDatabase()
  connection = openDb(database.url)
  db = connection.db
  await runMigrations(db)
  const rows = await db
    .insert(organizations)
    .values([
      { name: 'Test', slug: 'test' },
      { name: 'Other', slug: 'other' },
    ])
    .returning()
  orgId = rows[0]!.id
  otherOrgId = rows[1]!.id
})
afterAll(async () => {
  await connection?.close()
  await database?.drop()
})
beforeEach(async () => {
  await db.delete(projects)
  const [project] = await db.insert(projects).values({ orgId, key: 'DEMO', name: 'Demo' }).returning()
  projectId = project!.id
  streams = []
  bus = new EventBus()
  app = buildApp({ db, publicKeys: [publicKey], issuer: ISSUER, devSignIn: true }, { bus, heartbeatMs: 40 })
  url = await app.listen({ host: '127.0.0.1', port: 0 })
})
afterEach(async () => {
  streams.forEach((stream) => stream.leave())
  await app.close()
})

async function person(role: ProjectRole | null, { orgRole = 'member' as OrgRole, org = orgId } = {}) {
  people += 1
  const [user] = await db
    .insert(users)
    .values({ orgId: org, email: `p${people}@example.com`, displayName: 'P', orgRole })
    .returning()
  const userId = user!.id
  if (role) await db.insert(projectMembers).values({ projectId, userId, role })
  const actor = { userId, orgId: org, authMethod: 'session' } as const
  const { token } = await createAccessToken(db, actor, { name: 'Test', expiresInDays: 30 })
  return { userId, bearer: `Bearer ${token}` }
}

async function sign(audience: string, claims: Record<string, unknown> = {}) {
  const jwt = await new SignJWT(claims)
    .setProtectedHeader({ alg: 'EdDSA', typ: 'adlc+jwt', kid: 'k' })
    .setIssuer(ISSUER)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('60s')
    .sign(await importJWK({ ...publicKey, d: d! }, 'EdDSA'))
  return `Bearer ${jwt}`
}

interface Stream {
  response: Response
  text: string
  ended: boolean
  leave: () => void
}

/** Opens the stream over a real connection and collects what arrives. */
async function listen(authorization: string): Promise<Stream> {
  const leaving = new AbortController()
  const response = await fetch(`${url}${API_BASE_PATH}/events`, { headers: { authorization }, signal: leaving.signal })
  expect(response.status).toBe(200)
  const stream: Stream = { response, text: '', ended: false, leave: () => leaving.abort() }
  void (async () => {
    const decoder = new TextDecoder()
    for await (const chunk of response.body!) stream.text += decoder.decode(chunk as Uint8Array, { stream: true })
  })()
    .catch(() => {})
    .finally(() => (stream.ended = true))
  streams.push(stream)
  await vi.waitFor(() => expect(eventsOf(stream)).toEqual([READY]))
  return stream
}

const eventsOf = ({ text }: { text: string }): PlatformEvent[] =>
  [...text.matchAll(/^event: platform\ndata: (.+)\n\n/gm)].map((match) =>
    PlatformEventSchema.parse(JSON.parse(match[1]!)),
  )
const beats = ({ text }: { text: string }) => text.split(': keep-alive\n\n').length - 1

/** Two more heartbeats prove that everything published before them was handled. */
async function settled(stream: Stream) {
  const seen = beats(stream)
  await vi.waitFor(() => expect(beats(stream)).toBeGreaterThanOrEqual(seen + 2))
}

const changed = (action = 'updated', actorId: string | null = null): BusItem => ({
  orgId,
  projectId,
  event: { type: 'project.changed', projectKey: 'DEMO', action, actorId },
})
const patch = (authorization: string, name: string) =>
  app.inject({
    method: 'PATCH',
    url: `${API_BASE_PATH}/projects/DEMO`,
    headers: { authorization },
    payload: { name },
  })

it('refuses callers who are not signed in, and has no HEAD route', async () => {
  for (const authorization of [undefined, 'Bearer nope', await sign('adlc-api-auth')]) {
    const headers = authorization ? { authorization } : {}
    const response = await app.inject({ url: `${API_BASE_PATH}/events`, headers })
    expect([response.statusCode, response.json().error]).toEqual([401, 'unauthorized'])
  }
  const { bearer } = await person('viewer')
  const head = { method: 'HEAD', url: `${API_BASE_PATH}/events`, headers: { authorization: bearer } } as const
  expect((await app.inject(head)).statusCode).toBe(404)
})

it('accepts a token, a session and a dev session', async () => {
  const { userId, bearer } = await person('viewer')
  const stream = await listen(bearer)
  expect(stream.response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8')
  expect(stream.response.headers.get('cache-control')).toContain('no-transform')
  await listen(await sign('adlc-api', { sub: userId, sid: hashSessionId(await createSession(db, userId)) }))

  await seed(db)
  const [seeded] = await db.select().from(users).where(eq(users.email, 'developer@adlc.local'))
  const signIn = await app.inject({
    method: 'POST',
    url: '/internal/auth/dev-sign-in',
    headers: { authorization: await sign('adlc-api-auth') },
    payload: { userId: seeded!.id },
  })
  await listen(await sign('adlc-api', { sub: seeded!.id, sid: hashSessionId(signIn.json().sessionId) }))
})

it('tells only people who may see the project that it changed', async () => {
  const owner = await person('owner')
  const allowed = [
    await listen(owner.bearer),
    await listen((await person('viewer')).bearer),
    await listen((await person(null, { orgRole: 'org_admin' })).bearer),
  ]
  const others = [
    await listen((await person(null)).bearer),
    await listen((await person(null, { orgRole: 'org_admin', org: otherOrgId })).bearer),
  ]
  expect((await patch(owner.bearer, 'New')).statusCode).toBe(200)

  const event = { type: 'project.changed', projectKey: 'DEMO', action: 'updated', actorId: owner.userId }
  for (const stream of allowed) await vi.waitFor(() => expect(eventsOf(stream)).toEqual([READY, event]))
  for (const stream of others) {
    await settled(stream)
    expect(eventsOf(stream)).toEqual([READY])
  }
})

it('tells people who could see a project that it was archived, and nobody else', async () => {
  const owner = await person('owner')
  const viewer = await listen((await person('viewer')).bearer)
  const outsider = await listen((await person(null)).bearer)
  const url = `${API_BASE_PATH}/projects/DEMO/archive`
  expect((await app.inject({ method: 'POST', url, headers: { authorization: owner.bearer } })).statusCode).toBe(200)

  const event = { type: 'project.changed', projectKey: 'DEMO', action: 'archived', actorId: owner.userId }
  await vi.waitFor(() => expect(eventsOf(viewer)).toEqual([READY, event]))
  await settled(outsider)
  expect(eventsOf(outsider)).toEqual([READY])
})

it('tells about a new project, and about each change of its members', async () => {
  const admin = await person(null, { orgRole: 'org_admin' })
  const joining = await person(null)
  const [{ email } = { email: '' }] = await db.select().from(users).where(eq(users.id, joining.userId))
  const stream = await listen(admin.bearer)
  const send = async (method: 'POST' | 'PATCH' | 'DELETE', path: string, payload?: object) => {
    const headers = { authorization: admin.bearer }
    const url = `${API_BASE_PATH}/projects${path}`
    const response = await app.inject({ method, url, headers, ...(payload ? { payload } : {}) })
    expect(response.statusCode).toBeLessThan(300)
  }
  await send('POST', '', { name: 'New', key: 'NEW' })
  await send('POST', '/NEW/members', { email, role: 'viewer' })
  await send('PATCH', `/NEW/members/${joining.userId}`, { role: 'developer' })
  await send('DELETE', `/NEW/members/${joining.userId}`)

  const actions = ['created', 'member.added', 'member.updated', 'member.removed']
  const events = actions.map((action) => ({
    type: 'project.changed',
    projectKey: 'NEW',
    action,
    actorId: admin.userId,
  }))
  await vi.waitFor(() => expect(eventsOf(stream)).toEqual([READY, ...events]))
})

it('says nothing when a change is refused or changes nothing', async () => {
  const owner = await person('owner')
  const stream = await listen(owner.bearer)
  expect((await patch(owner.bearer, 'Demo')).statusCode).toBe(200)
  expect((await patch((await person('viewer')).bearer, 'New')).statusCode).toBe(403)
  await settled(stream)
  expect(eventsOf(stream)).toEqual([READY])
})

it('tells only the person that their accounts changed', async () => {
  const [ada, admin] = [await person('developer'), await person('owner', { orgRole: 'org_admin' })]
  const [hers, hersToo, other] = [await listen(ada.bearer), await listen(ada.bearer), await listen(admin.bearer)]
  bus.accountChanged(ada.userId)
  await settled(other)
  for (const stream of [hers, hersToo]) expect(eventsOf(stream)).toEqual([READY, { type: 'account.changed' }])
  expect(eventsOf(other)).toEqual([READY])
})

it('keeps the order in which events were published', async () => {
  const stream = await listen((await person('viewer')).bearer)
  const actions = Array.from({ length: 20 }, (_, i) => `step-${i}`)
  actions.forEach((action) => bus.publish(changed(action)))
  // Each event checks access in the database, one after the other.
  await vi.waitFor(
    () => expect(eventsOf(stream).flatMap((event) => ('action' in event ? event.action : []))).toEqual(actions),
    { timeout: 15_000 },
  )
})

it('stops telling someone who left the project, and keeps their stream open', async () => {
  const { userId, bearer } = await person('viewer')
  const stream = await listen(bearer)
  await db.delete(projectMembers).where(eq(projectMembers.userId, userId))
  bus.publish(changed())
  await settled(stream)
  expect(eventsOf(stream)).toEqual([READY])
  expect(stream.ended).toBe(false)
})

it('ends the stream without the event once the token or session is revoked', async () => {
  const { userId, bearer } = await person('owner')
  const sid = hashSessionId(await createSession(db, userId))
  const byToken = await listen(bearer)
  const bySession = await listen(await sign('adlc-api', { sub: userId, sid }))

  await revokeUserAccessTokens(db, userId)
  bus.publish(changed())
  await vi.waitFor(() => expect(byToken.ended).toBe(true))
  expect(eventsOf(byToken)).toEqual([READY])
  await vi.waitFor(() => expect(eventsOf(bySession)).toHaveLength(2))

  // Nothing is published here: the heartbeat notices.
  await revokeSession(db, sid)
  await vi.waitFor(() => expect(bySession.ended).toBe(true))
})

it('does not keep a session alive', async () => {
  const { userId } = await person('viewer')
  const sid = hashSessionId(await createSession(db, userId))
  const stream = await listen(await sign('adlc-api', { sub: userId, sid }))
  await db
    .update(sessions)
    .set({ lastSeenAt: sql`now() - interval '1 hour'` })
    .where(eq(sessions.id, sid))
  const read = async () => (await db.select().from(sessions).where(eq(sessions.id, sid)))[0]
  const before = await read()
  await settled(stream)
  expect(await read()).toEqual(before)
})

it('closes with streams open, and forgets a client that left', async () => {
  const unsubscribed = vi.fn()
  const subscribe = bus.subscribe.bind(bus)
  vi.spyOn(bus, 'subscribe').mockImplementation((listener) => {
    const stop = subscribe(listener)
    return () => {
      unsubscribed()
      stop()
    }
  })
  const { bearer } = await person('viewer')
  const gone = await listen(bearer)
  const stays = await listen(bearer)
  gone.leave()
  await vi.waitFor(() => expect(unsubscribed).toHaveBeenCalledOnce())
  await app.close()
  await vi.waitFor(() => expect(stays.ended).toBe(true))
  expect(unsubscribed).toHaveBeenCalledTimes(2)
})
