import { AI_PROVIDER_ADDRESSES } from '@adlc/contracts'
import { and, eq, like, sql } from 'drizzle-orm'
import { setUpBoard, setUpCatalog } from '../projects/service.js'
import type { CredentialCipher } from '../repos/cipher.js'
import { BUILTIN_AGENTS, WORKFLOW_TEMPLATES } from './catalog.js'
import type { Db } from './client.js'
import { debugExample } from './debugExample.js'
import { demoContent, type DemoPeople } from './demoContent.js'
import {
  agents,
  aiProviders,
  auditLog,
  debugSessions,
  diagnoses,
  mcpServers,
  memoryItems,
  personalMemories,
  organizations,
  projectMembers,
  projects,
  runEvents,
  runs,
  runSteps,
  stories,
  storyActivity,
  storyTasks,
  testResults,
  testRuns,
  users,
  workflows,
} from './schema.js'

const ORGANIZATION = { slug: 'demo', name: 'Demo Organization' }
const ADMIN = { email: 'admin@adlc.local', displayName: 'Asha Admin', orgRole: 'org_admin' } as const
const OWNER = { email: 'owner@adlc.local', displayName: 'Owen Owner' }
const DEVELOPER = { email: 'developer@adlc.local', displayName: 'Devi Developer' }
/** The people dev mode can sign in as. */
export const SEEDED_USER_EMAILS: readonly string[] = [ADMIN.email, OWNER.email, DEVELOPER.email]
const PROJECT = { key: 'DEMO', name: 'Demo Project', description: 'A sample project for local development.' }

type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0]

/**
 * Adds the demo organization, users and project with its board, a little work and a failed run, and the catalog that
 * ships with the platform. Running it again changes nothing, except that built-in agents and workflow templates follow
 * their definition in catalog.ts. The AI providers need a `cipher`, because even a made-up key is stored encrypted.
 */
export async function seed(db: Db, cipher: CredentialCipher | null = null): Promise<void> {
  await db.transaction(async (tx) => {
    const { orgId, projectId, people } = await seedDemoProject(tx)
    await seedCatalog(tx)
    await setUpCatalog(tx, projectId)
    await setUpBoard(tx, projectId)
    await seedDemoContent(tx, orgId, projectId, people)
    await seedFailedRun(tx, projectId, people.developer)
    if (cipher) await seedProviders(tx, orgId, people.admin, cipher)
    await seedMcpServer(tx, orgId, people.admin)
  })
}

/** Rows that already exist are left as they are. */
async function seedDemoProject(tx: Transaction): Promise<{ orgId: string; projectId: string; people: DemoPeople }> {
  await tx.insert(organizations).values(ORGANIZATION).onConflictDoNothing()
  const [organization] = await tx.select().from(organizations).where(eq(organizations.slug, ORGANIZATION.slug))
  const orgId = organization!.id

  const addUser = async (user: Omit<typeof users.$inferInsert, 'orgId'>) => {
    await tx
      .insert(users)
      .values({ ...user, orgId })
      .onConflictDoNothing()
    const [row] = await tx.select().from(users).where(eq(users.email, user.email))
    return row!.id
  }
  const people = { admin: await addUser(ADMIN), owner: await addUser(OWNER), developer: await addUser(DEVELOPER) }

  // Members come with the project. Later runs do not bring back a member somebody removed.
  const [added] = await tx
    .insert(projects)
    .values({ ...PROJECT, orgId })
    .onConflictDoNothing()
    .returning()
  if (added) {
    await tx.insert(projectMembers).values([
      { projectId: added.id, userId: people.owner, role: 'owner' },
      { projectId: added.id, userId: people.developer, role: 'developer' },
    ])
    return { orgId, projectId: added.id, people }
  }
  const [existing] = await tx
    .select()
    .from(projects)
    .where(and(eq(projects.orgId, orgId), eq(projects.key, PROJECT.key)))
  return { orgId, projectId: existing!.id, people }
}

/** Only for a project that never had a story, so that nothing a person deleted comes back. */
async function seedDemoContent(tx: Transaction, orgId: string, projectId: string, people: DemoPeople): Promise<void> {
  const content = demoContent(orgId, projectId, people)
  // Taking the numbers first also makes sure that only one seed adds the stories.
  const [fresh] = await tx
    .update(projects)
    .set({ nextStoryNumber: content.stories.length + 1 })
    .where(and(eq(projects.id, projectId), eq(projects.nextStoryNumber, 1)))
    .returning()
  if (!fresh) return
  await tx.insert(stories).values(content.stories)
  await tx.insert(storyTasks).values(content.tasks)
  await tx.insert(storyActivity).values(content.activity)
  await tx.insert(runs).values(content.runs)
  // Some came from one of the runs.
  await tx.insert(memoryItems).values(content.memories)
  await tx.insert(personalMemories).values(content.personalMemories)
}

/** A failed run with a debug session and its diagnosis. Later runs of the seed leave it as it is. */
async function seedFailedRun(tx: Transaction, projectId: string, userId: string): Promise<void> {
  const example = debugExample(projectId, userId)
  const [added] = await tx.insert(runs).values(example.run).onConflictDoNothing().returning()
  if (!added) return
  await tx.insert(runSteps).values(example.step)
  await tx.insert(runEvents).values(example.events)
  await tx.insert(testRuns).values(example.testRun)
  await tx.insert(testResults).values(example.results)
  await tx.insert(debugSessions).values(example.session)
  await tx.insert(diagnoses).values(example.diagnosis)
}

/** Their keys are made up. They count as refused, so nobody can pick their models and nothing is sent there. */
const PROVIDERS = [
  { id: '00000000-0000-4000-8000-0000000a1001', name: 'Anthropic (demo)', kind: 'anthropic' },
  { id: '00000000-0000-4000-8000-0000000a1002', name: 'Groq (demo)', kind: 'groq' },
] as const

/** Only for an organization that never had a provider, so that nothing a person removed comes back. */
async function seedProviders(tx: Transaction, orgId: string, adminId: string, cipher: CredentialCipher): Promise<void> {
  const [had] = await tx
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(and(eq(auditLog.orgId, orgId), like(auditLog.action, 'ai_provider.%')))
    .limit(1)
  if (had) return
  const testProblem = 'The key of the demo data is made up. An administrator can replace it.'
  await tx
    .insert(aiProviders)
    .values(
      PROVIDERS.map(({ id, name, kind }) => ({
        id,
        orgId,
        name,
        kind,
        baseUrl: AI_PROVIDER_ADDRESSES[kind],
        keyEnc: cipher.encrypt('made-up-demo-key', { table: 'ai_providers', rowId: id }),
        testedAt: new Date(),
        testProblem,
        createdById: adminId,
      })),
    )
    .onConflictDoNothing()
}

/** Its address is made up, so it is switched off and nothing is sent there. */
async function seedMcpServer(tx: Transaction, orgId: string, adminId: string): Promise<void> {
  const [had] = await tx
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(and(eq(auditLog.orgId, orgId), like(auditLog.action, 'mcp_server.%')))
    .limit(1)
  if (had) return
  await tx
    .insert(mcpServers)
    .values({
      id: '00000000-0000-4000-8000-0000000a2001',
      orgId,
      name: 'Notes (demo)',
      slug: 'notes_demo',
      transport: 'http',
      url: 'https://notes.example.com/mcp',
      enabled: false,
      foundTools: [
        { name: 'search_notes', title: 'Search notes', description: 'Finds notes by their words.', readOnly: true },
        { name: 'add_note', title: 'Add a note', description: 'Writes a new note.', readOnly: false },
        { name: 'list_tags', title: 'List tags', description: 'Lists all tags.', readOnly: true, isNew: true },
      ],
      testedAt: new Date(),
      createdById: adminId,
    })
    .onConflictDoNothing()
}

/** Nobody can edit built-in agents and templates in the platform, so they are updated to match the code. */
async function seedCatalog(tx: Transaction): Promise<void> {
  for (const agent of BUILTIN_AGENTS) {
    await tx
      .insert(agents)
      .values({ ...agent, source: 'builtin' })
      .onConflictDoUpdate({ target: [agents.projectId, agents.branch, agents.slug], set: agent })
  }
  for (const spec of WORKFLOW_TEMPLATES) {
    const { name, description } = spec
    await tx
      .insert(workflows)
      .values({ name, description, spec })
      .onConflictDoUpdate({
        target: workflows.name,
        targetWhere: sql`${workflows.projectId} is null`,
        set: { description, spec },
      })
  }
}
