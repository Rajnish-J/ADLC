import { DEFAULT_BOARD_COLUMNS } from '@adlc/contracts'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { BUILTIN_AGENTS, WORKFLOW_TEMPLATES } from './catalog.js'
import type { Db } from './client.js'
import {
  agents,
  organizations,
  projectAgents,
  projectBoards,
  projectMembers,
  projects,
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
 * Adds the demo organization, users and project with its board, and the catalog that ships with the platform. Running it
 * again changes nothing, except that built-in agents and workflow templates follow their definition in catalog.ts.
 */
export async function seed(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    const projectId = await seedDemoProject(tx)
    await seedCatalog(tx)
    await setUpCatalog(tx, projectId)
    await setUpBoard(tx, projectId)
  })
}

/** Rows that already exist are left as they are. Returns the id of the project. */
async function seedDemoProject(tx: Transaction): Promise<string> {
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
  await addUser(ADMIN)
  const ownerId = await addUser(OWNER)
  const developerId = await addUser(DEVELOPER)

  // Members come with the project. Later runs do not bring back a member somebody removed.
  const [added] = await tx
    .insert(projects)
    .values({ ...PROJECT, orgId })
    .onConflictDoNothing()
    .returning()
  if (added) {
    await tx.insert(projectMembers).values([
      { projectId: added.id, userId: ownerId, role: 'owner' },
      { projectId: added.id, userId: developerId, role: 'developer' },
    ])
    return added.id
  }
  const [existing] = await tx
    .select()
    .from(projects)
    .where(and(eq(projects.orgId, orgId), eq(projects.key, PROJECT.key)))
  return existing!.id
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

/** Gives a project its own copies of the templates, unless it has workflows, and turns on the built-in agents. */
async function setUpCatalog(tx: Transaction, projectId: string): Promise<void> {
  const [workflow] = await tx.select().from(workflows).where(eq(workflows.projectId, projectId)).limit(1)
  if (!workflow) {
    await tx.insert(workflows).values(
      WORKFLOW_TEMPLATES.map((spec, i) => ({
        projectId,
        name: spec.name,
        description: spec.description,
        isDefault: i === 0,
        spec,
      })),
    )
  }
  const builtins = await tx.select({ agentId: agents.id }).from(agents).where(isNull(agents.projectId))
  // An agent that somebody turned off stays off.
  await tx
    .insert(projectAgents)
    .values(builtins.map(({ agentId }) => ({ projectId, agentId })))
    .onConflictDoNothing()
}

/** Gives a project the default board, unless it has a board. */
async function setUpBoard(tx: Transaction, projectId: string): Promise<void> {
  const [board] = await tx.select().from(projectBoards).where(eq(projectBoards.projectId, projectId)).limit(1)
  if (board) return
  await tx
    .insert(projectBoards)
    .values({ projectId, name: 'Board', isDefault: true, columns: [...DEFAULT_BOARD_COLUMNS] })
}
