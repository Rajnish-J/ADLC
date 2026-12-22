import { eq } from 'drizzle-orm'
import type { Db } from './client.js'
import { organizations, projectMembers, projects, users } from './schema.js'

const ORGANIZATION = { slug: 'demo', name: 'Demo Organization' }
const ADMIN = { email: 'admin@adlc.local', displayName: 'Asha Admin', orgRole: 'org_admin' } as const
const OWNER = { email: 'owner@adlc.local', displayName: 'Owen Owner' }
const DEVELOPER = { email: 'developer@adlc.local', displayName: 'Devi Developer' }
const PROJECT = { key: 'DEMO', name: 'Demo Project', description: 'A sample project for local development.' }

/**
 * Adds the demo organization, users and project where they are missing. Rows that already exist are left as they are,
 * so running it again changes nothing. Default agents, skills and workflows are added with their tables (#7).
 */
export async function seed(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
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
    const [project] = await tx
      .insert(projects)
      .values({ ...PROJECT, orgId })
      .onConflictDoNothing()
      .returning()
    if (!project) return
    await tx.insert(projectMembers).values([
      { projectId: project.id, userId: ownerId, role: 'owner' },
      { projectId: project.id, userId: developerId, role: 'developer' },
    ])
  })
}
