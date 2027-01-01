import { DEFAULT_BOARD_COLUMNS } from '@adlc/contracts'
import { and, eq, isNull } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { BUILTIN_AGENTS, STORY_DELIVERY, WORKFLOW_TEMPLATES } from './catalog.js'
import { withDb, type Db } from './client.js'
import { runMigrations } from './migrate.js'
import { CredentialCipher } from '../repos/cipher.js'
import {
  agents,
  aiProviders,
  auditLog,
  debugSessions,
  diagnoses,
  mcpServers,
  memoryItems,
  organizations,
  projectAgents,
  projectBoards,
  projectMembers,
  projects,
  runs,
  stories,
  storyActivity,
  storyTasks,
  users,
  workflows,
} from './schema.js'
import { seed } from './seed.js'
import { createTestDatabase } from './testDatabase.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>

const contents = async (db: Db) => ({
  organizations: await db.select().from(organizations),
  users: await db.select().from(users).orderBy(users.email),
  projects: await db.select().from(projects),
  members: await db.select().from(projectMembers).orderBy(projectMembers.role),
  agents: await db.select().from(agents).orderBy(agents.slug),
  projectAgents: await db.select().from(projectAgents).orderBy(projectAgents.agentId),
  workflows: await db.select().from(workflows).orderBy(workflows.id),
  boards: await db.select().from(projectBoards),
  sessions: await db.select().from(debugSessions),
  diagnoses: await db.select().from(diagnoses),
  stories: await db.select().from(stories).orderBy(stories.number),
  tasks: await db.select().from(storyTasks).orderBy(storyTasks.id),
  activity: await db.select().from(storyActivity).orderBy(storyActivity.id),
  memories: await db.select().from(memoryItems).orderBy(memoryItems.id),
  runs: await db.select().from(runs).orderBy(runs.id),
})

beforeAll(async () => {
  database = await createTestDatabase()
  await withDb(database.url, async (db) => {
    await runMigrations(db)
    await seed(db)
  })
})
afterAll(() => database?.drop())

it('creates one organization, an org admin, two demo users and one demo project', async () => {
  const data = await withDb(database.url, contents)
  expect(data.organizations).toHaveLength(1)
  expect(data.users.map(({ email, orgRole }) => [email, orgRole])).toEqual([
    ['admin@adlc.local', 'org_admin'],
    ['developer@adlc.local', 'member'],
    ['owner@adlc.local', 'member'],
  ])
  expect(data.projects.map(({ key }) => key)).toEqual(['DEMO'])
  expect(data.members.map(({ role }) => role)).toEqual(['owner', 'developer'])
})

it('changes nothing when it runs again, and keeps edits', async () => {
  await withDb(database.url, async (db) => {
    await db.update(users).set({ displayName: 'Renamed' }).where(eq(users.email, 'owner@adlc.local'))
    await db.delete(projectMembers).where(eq(projectMembers.role, 'developer'))
    const before = await contents(db)
    await seed(db)
    expect(await contents(db)).toEqual(before)
  })
})

it('creates the built-in agents and turns them on in the demo project', async () => {
  const data = await withDb(database.url, contents)
  expect(data.agents.map(({ slug, source }) => [slug, source])).toEqual(
    ['implementer', 'planner', 'pr-author', 'reviewer', 'tester'].map((slug) => [slug, 'builtin']),
  )
  expect(data.projectAgents.map(({ enabled }) => enabled)).toEqual(BUILTIN_AGENTS.map(() => true))
})

it('creates the workflow templates and copies them into the demo project', async () => {
  const data = await withDb(database.url, contents)
  const list = (own: boolean) =>
    data.workflows
      .filter(({ projectId }) => (projectId !== null) === own)
      .map(({ name, isDefault }) => [name, isDefault])
      .sort()
  expect(list(false)).toEqual([
    ['Implement, test and fix', false],
    ['Quick fix', false],
    ['Story delivery', false],
  ])
  expect(list(true)).toEqual([
    ['Implement, test and fix', false],
    ['Quick fix', false],
    ['Story delivery', true],
  ])
})

it('gives the demo project a failed run with a session and its diagnosis', async () => {
  const data = await withDb(database.url, contents)
  expect(data.sessions).toMatchObject([{ status: 'diagnosed', trigger: 'tests_failed' }])
  expect(data.diagnoses).toMatchObject([{ sessionId: data.sessions[0]!.id, version: 1 }])
})

it('gives the demo project a little work, with numbers left for new stories and tasks', async () => {
  const data = await withDb(database.url, contents)
  expect(data.stories.map(({ number }) => number)).toEqual([1, 2, 3, 4, 5, 6])
  expect(data.projects[0]!.nextStoryNumber).toBe(7)
  expect(data.stories.map(({ nextTaskNumber }) => nextTaskNumber)).toEqual([2, 3, 2, 2, 2, 1])
  expect(data.tasks).toHaveLength(6)
  expect(data.memories).toHaveLength(5)
  expect(data.runs).toHaveLength(5)
  // Nothing for the orchestrator to pick up.
  expect(data.runs.every(({ status }) => ['completed', 'cancelled', 'failed'].includes(status))).toBe(true)
})

it('does not bring back a story that was deleted', async () => {
  await withDb(database.url, async (db) => {
    await db.delete(stories).where(eq(stories.number, 6))
    await seed(db)
    expect((await contents(db)).stories).toHaveLength(5)
  })
})

it('gives the demo project a default board with a column for every status', async () => {
  const { boards } = await withDb(database.url, contents)
  expect(boards).toMatchObject([{ name: 'Board', isDefault: true, columns: DEFAULT_BOARD_COLUMNS }])
})

it('keeps an edited board, and adds one to a database that was seeded before boards existed', async () => {
  await withDb(database.url, async (db) => {
    const columns = [{ status: 'done', name: 'Shipped' }] as const
    await db.update(projectBoards).set({ name: 'Ours', columns: [...columns] })
    await seed(db)
    expect((await contents(db)).boards).toMatchObject([{ name: 'Ours', columns }])

    await db.delete(projectBoards)
    await seed(db)
    expect((await contents(db)).boards).toMatchObject([{ name: 'Board', isDefault: true }])
  })
})

it('keeps the choices of a project when it runs again', async () => {
  await withDb(database.url, async (db) => {
    await db.update(projectAgents).set({ enabled: false })
    await db.delete(workflows).where(and(eq(workflows.name, 'Quick fix'), eq(workflows.isDefault, false)))
    await db.update(workflows).set({ name: 'Ours', version: 2 }).where(eq(workflows.isDefault, true))
    await seed(db)
    const data = await contents(db)
    expect(data.projectAgents.every(({ enabled }) => !enabled)).toBe(true)
    const own = data.workflows.filter(({ projectId }) => projectId !== null)
    expect(own.map(({ name, version }) => [name, version]).sort()).toEqual([
      ['Implement, test and fix', 1],
      ['Ours', 2],
    ])
  })
})

it('brings built-in agents and templates back in line with the code', async () => {
  await withDb(database.url, async (db) => {
    await db.update(agents).set({ instructions: 'Old' }).where(eq(agents.slug, 'planner'))
    await db
      .update(workflows)
      .set({ spec: { ...STORY_DELIVERY, nodes: [], edges: [] } })
      .where(isNull(workflows.projectId))
    await seed(db)
    const data = await contents(db)
    const planner = data.agents.find(({ slug }) => slug === 'planner')
    expect(planner?.instructions).toBe(BUILTIN_AGENTS.find(({ slug }) => slug === 'planner')?.instructions)
    const templates = data.workflows.filter(({ projectId }) => projectId === null).map(({ spec }) => spec)
    expect(templates).toHaveLength(WORKFLOW_TEMPLATES.length)
    expect(templates).toEqual(expect.arrayContaining(WORKFLOW_TEMPLATES))
  })
})

it('adds the catalog to a database that was seeded before the catalog existed', async () => {
  await withDb(database.url, async (db) => {
    await db.delete(workflows)
    await db.delete(agents)
    const membersBefore = (await contents(db)).members
    await seed(db)
    const data = await contents(db)
    expect(data.agents).toHaveLength(BUILTIN_AGENTS.length)
    expect(data.projectAgents).toHaveLength(BUILTIN_AGENTS.length)
    expect(data.workflows).toHaveLength(2 * WORKFLOW_TEMPLATES.length)
    expect(data.members).toEqual(membersBefore)
  })
})

it('adds AI providers that nobody can use, once, and only when their made-up keys can be encrypted', async () => {
  const cipher = new CredentialCipher(Buffer.alloc(32, 7).toString('base64'))
  await withDb(database.url, async (db) => {
    const providers = () => db.select().from(aiProviders).orderBy(aiProviders.name)
    expect(await providers()).toEqual([])
    await seed(db, cipher)
    const added = await providers()
    expect(added.map(({ name, testProblem }) => [name, testProblem !== null])).toEqual([
      ['Anthropic (demo)', true],
      ['Groq (demo)', true],
    ])
    await seed(db, cipher)
    expect(await providers()).toEqual(added)

    // Somebody removed them, which the audit log knows.
    await db.delete(aiProviders)
    const orgId = added[0]!.orgId
    await db.insert(auditLog).values({
      orgId,
      client: 'web',
      action: 'ai_provider.deleted',
      targetType: 'ai_provider',
      targetId: added[0]!.id,
    })
    await seed(db, cipher)
    expect(await providers()).toEqual([])
  })
})

it('adds an MCP server that is switched off, once', async () => {
  await withDb(database.url, async (db) => {
    const servers = () => db.select().from(mcpServers)
    await seed(db)
    const added = await servers()
    expect(added.map(({ name, enabled, foundTools }) => [name, enabled, foundTools.length])).toEqual([
      ['Notes (demo)', false, 3],
    ])
    await seed(db)
    expect(await servers()).toEqual(added)

    // Somebody removed it, which the audit log knows.
    await db.delete(mcpServers)
    const { orgId, id } = added[0]!
    await db.insert(auditLog).values({
      ...{ orgId, client: 'web', action: 'mcp_server.deleted' },
      ...{ targetType: 'mcp_server', targetId: id },
    })
    await seed(db)
    expect(await servers()).toEqual([])
  })
})
