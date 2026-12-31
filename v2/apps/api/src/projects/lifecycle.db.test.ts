// Contract tests of listing, creating, configuring and archiving projects.
import {
  ApiErrorSchema,
  DEFAULT_BOARD_COLUMNS,
  MeSchema,
  ProjectDetailsSchema,
  ProjectListSchema,
  type OrgRole,
  type ProjectRole,
} from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { buildApp } from '../app.js'
import { createAccessToken } from '../auth/tokens.js'
import { BUILTIN_AGENTS, WORKFLOW_TEMPLATES } from '../db/catalog.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import {
  auditLog,
  organizations,
  projectAgents,
  projectBoards,
  projectMembers,
  projects,
  users,
  workflows,
} from '../db/schema.js'
import { seed } from '../db/seed.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { archiveProject, createProject, updateProject } from './service.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let db: ReturnType<typeof openDb>['db']
let app: ReturnType<typeof buildApp>
let organization: typeof organizations.$inferSelect
let otherOrganization: typeof organizations.$inferSelect
let projectId: string
let people = 0

beforeAll(async () => {
  database = await createTestDatabase()
  connection = openDb(database.url)
  db = connection.db
  await runMigrations(db)
  // For the built-in agents.
  await seed(db)
  const rows = await db
    .insert(organizations)
    .values([
      { name: 'Test', slug: 'test' },
      { name: 'Other', slug: 'other' },
    ])
    .returning()
  organization = rows[0]!
  otherOrganization = rows[1]!
  app = buildApp({ db, publicKeys: [], issuer: 'http://localhost:3000' })
})
afterAll(async () => {
  await app?.close()
  await connection?.close()
  await database?.drop()
})
beforeEach(async () => {
  await db.delete(projects)
  const [project] = await db.insert(projects).values({ orgId: organization.id, key: 'DEMO', name: 'Demo' }).returning()
  projectId = project!.id
})

async function person(role: ProjectRole | null, { orgRole = 'member' as OrgRole, org = organization } = {}) {
  people += 1
  const [user] = await db
    .insert(users)
    .values({ orgId: org.id, email: `p${people}@example.com`, displayName: 'P', orgRole })
    .returning()
  if (role) await db.insert(projectMembers).values({ projectId, userId: user!.id, role })
  const actor = { userId: user!.id, orgId: org.id, authMethod: 'session' } as const
  const { token } = await createAccessToken(db, actor, { name: 'Test', expiresInDays: 30 })
  const call = (method: 'GET' | 'POST' | 'PATCH', path: string, payload?: object) =>
    app.inject({
      method,
      url: `/api/v1${path}`,
      headers: { authorization: `Bearer ${token}` },
      ...(payload ? { payload } : {}),
    })
  const caller = { me: MeSchema.parse({ user, organization: org }), authMethod: 'session' } as const
  return { id: user!.id, caller, call }
}

const admin = () => person(null, { orgRole: 'org_admin' })
const errorOf = (response: { json: () => unknown }) => ApiErrorSchema.strict().parse(response.json()).error
const audit = (id = projectId) => db.select().from(auditLog).where(eq(auditLog.projectId, id))
const stored = async () => (await db.select().from(projects).where(eq(projects.id, projectId)))[0]!

const keysSeenBy = async ({ call }: Awaited<ReturnType<typeof person>>) => {
  const response = await call('GET', '/projects')
  expect(response.statusCode).toBe(200)
  return ProjectListSchema.parse(response.json()).projects.map(({ project }) => project.key)
}

it('lists the projects the caller may see, by name, without archived ones', async () => {
  await db.insert(projects).values([
    { orgId: organization.id, key: 'ALPHA', name: 'Alpha' },
    { orgId: organization.id, key: 'OLD', name: 'Old', archivedAt: new Date() },
    { orgId: otherOrganization.id, key: 'THEIRS', name: 'Theirs' },
  ])
  expect(await keysSeenBy(await admin())).toEqual(['ALPHA', 'DEMO'])
  expect(await keysSeenBy(await person('viewer'))).toEqual(['DEMO'])
  expect(await keysSeenBy(await person(null))).toEqual([])
  expect((await app.inject({ url: '/api/v1/projects' })).statusCode).toBe(401)
})

it('creates a project with its owner, board, workflows and agents, and records it', async () => {
  const creator = await admin()
  const response = await creator.call('POST', '/projects', { name: 'Payment Service' })
  expect(response.statusCode).toBe(201)
  const { project, role } = ProjectDetailsSchema.parse(response.json())
  expect(project).toMatchObject({ key: 'PS', name: 'Payment Service', description: '', settings: {} })
  expect(role).toBe('owner')

  const { id } = project
  expect(await db.select().from(projectMembers).where(eq(projectMembers.projectId, id))).toMatchObject([
    { userId: creator.id, role: 'owner' },
  ])
  const [board] = await db.select().from(projectBoards).where(eq(projectBoards.projectId, id))
  expect(board).toMatchObject({ isDefault: true, columns: DEFAULT_BOARD_COLUMNS })
  const copies = await db.select().from(workflows).where(eq(workflows.projectId, id))
  expect(copies).toHaveLength(WORKFLOW_TEMPLATES.length)
  expect(copies.filter((workflow) => workflow.isDefault)).toHaveLength(1)
  const enabled = await db.select().from(projectAgents).where(eq(projectAgents.projectId, id))
  expect(enabled).toHaveLength(BUILTIN_AGENTS.length)
  expect(await audit(id)).toMatchObject([
    {
      actorId: creator.id,
      action: 'project.created',
      targetId: id,
      before: null,
      after: { key: 'PS', authMethod: 'token' },
      client: 'api',
    },
  ])
})

it('numbers a generated key that is taken, and refuses a taken key that was asked for', async () => {
  const { call } = await admin()
  const create = (body: object) => call('POST', '/projects', body)
  const keyOf = async (body: object) => ProjectDetailsSchema.parse((await create(body)).json()).project.key

  expect(await keyOf({ name: 'Demo' })).toBe('DEMO2')
  expect(await keyOf({ name: 'Demo' })).toBe('DEMO3')
  expect(await keyOf({ name: 'Anything', key: 'pay' })).toBe('PAY')
  const refused = await create({ name: 'Again', key: 'PAY' })
  expect([refused.statusCode, errorOf(refused)]).toEqual([409, 'key_taken'])
})

it('lets only org admins create projects', async () => {
  for (const role of ['owner', 'lead', 'developer', 'viewer', null] as const) {
    const { call, caller } = await person(role)
    const response = await call('POST', '/projects', { name: 'New' })
    expect([response.statusCode, errorOf(response)]).toEqual([403, 'forbidden'])
    await expect(createProject(db, caller, { name: 'New', description: '' })).rejects.toMatchObject({ statusCode: 403 })
  }
  expect(await db.select().from(projects).where(eq(projects.name, 'New'))).toEqual([])
  const invalid = await (await admin()).call('POST', '/projects', { name: '' })
  expect([invalid.statusCode, errorOf(invalid)]).toEqual([400, 'invalid_request'])
})

it('merges settings, removes what is set to null, and records only their names', async () => {
  const { call } = await person('owner')
  const settings = async (change: object) => {
    const response = await call('PATCH', '/projects/DEMO', { settings: change })
    expect(response.statusCode).toBe(200)
    return ProjectDetailsSchema.parse(response.json()).project.settings
  }
  expect(await settings({ token: 'hunter2', theme: { dark: true } })).toEqual({
    token: 'hunter2',
    theme: { dark: true },
  })
  expect(await settings({ token: null, limit: 3 })).toEqual({ theme: { dark: true }, limit: 3 })
  // Sending what is saved, or removing what is not there, changes and records nothing.
  await settings({ limit: 3, theme: { dark: true }, absent: null })

  const entries = await audit()
  expect(entries.map(({ after }) => after)).toEqual([
    { settingsKeys: ['token', 'theme'], authMethod: 'token' },
    { settingsKeys: ['token', 'limit'], authMethod: 'token' },
  ])
  expect(JSON.stringify(entries)).not.toContain('hunter2')
})

it('saves, empties and removes the allowed harnesses, and refuses anything else', async () => {
  const { call } = await person('owner')
  const allow = (allowedHarnesses: unknown) =>
    call('PATCH', '/projects/DEMO', { settings: { theme: 'dark', allowedHarnesses } })
  for (const allowed of [['claude-code', 'copilot'], []]) {
    expect((await allow(allowed)).statusCode).toBe(200)
    expect((await stored()).settings).toEqual({ theme: 'dark', allowedHarnesses: allowed })
  }
  for (const wrong of [['Claude Code'], 'copilot']) {
    const response = await allow(wrong)
    expect([response.statusCode, errorOf(response)]).toEqual([400, 'invalid_request'])
  }
  expect((await allow(null)).statusCode).toBe(200)
  expect((await stored()).settings).toEqual({ theme: 'dark' })
})

it('refuses settings that would get too large, or that the database cannot hold', async () => {
  const { call } = await person('owner')
  const patch = (settings: object) => call('PATCH', '/projects/DEMO', { settings })
  expect((await patch({ a: 'x'.repeat(10_000) })).statusCode).toBe(200)
  for (const change of [{ b: 'x'.repeat(10_000) }, { b: '\u0000' }, { b: '\ud800' }]) {
    const response = await patch(change)
    expect([response.statusCode, errorOf(response)]).toEqual([400, 'invalid_request'])
  }
  expect(Object.keys((await stored()).settings)).toEqual(['a'])
})

it.each<[ProjectRole | null, OrgRole, number]>([
  [null, 'org_admin', 200],
  ['owner', 'member', 200],
  ['lead', 'member', 403],
  ['developer', 'member', 403],
  ['viewer', 'member', 403],
  [null, 'member', 404],
])('role %s, org role %s: archiving answers %i', async (role, orgRole, status) => {
  const { call, caller } = await person(role, { orgRole })
  const response = await call('POST', '/projects/DEMO/archive')
  expect(response.statusCode).toBe(status)
  if (status === 200) {
    expect(ProjectDetailsSchema.parse(response.json()).project.archivedAt).not.toBeNull()
    expect(await audit()).toMatchObject([{ action: 'project.archived', before: { archivedAt: null } }])
    // Archived is as good as gone, also for who archived it.
    expect((await call('GET', '/projects/DEMO')).statusCode).toBe(404)
    expect((await call('POST', '/projects/DEMO/archive')).statusCode).toBe(404)
    await expect(updateProject(db, caller, 'DEMO', { name: 'New' })).rejects.toMatchObject({ statusCode: 404 })
    return
  }
  expect(errorOf(response)).toBe(status === 403 ? 'forbidden' : 'not_found')
  await expect(archiveProject(db, caller, 'DEMO')).rejects.toMatchObject({ statusCode: status })
  expect((await stored()).archivedAt).toBeNull()
  expect(await audit()).toEqual([])
})

it('does not find another organization’s project to archive', async () => {
  const { call } = await person(null, { orgRole: 'org_admin', org: otherOrganization })
  expect((await call('POST', '/projects/DEMO/archive')).statusCode).toBe(404)
  expect((await stored()).archivedAt).toBeNull()
})
