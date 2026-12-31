// What every story, task and link service needs. It reads, locks and announces; the services write.
import type { Me } from '@adlc/contracts'
import { and, eq, isNull } from 'drizzle-orm'
import type { ProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { projectMembers, stories, users } from '../db/schema.js'
import { HttpError, notFound } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { lockProject, type Caller, type Transaction } from '../projects/service.js'
import type { StoryRow } from './present.js'

export interface StoryAccess extends ProjectAccess {
  story: StoryRow
}

/** A number from a path, such as the 42 of DEMO-42. Null when it cannot be one. */
export const numberFrom = (text: string): number | null => (/^[1-9]\d{0,8}$/.test(text) ? Number(text) : null)

export async function findStory(db: Pick<Db, 'select'>, access: ProjectAccess, number: string): Promise<StoryRow> {
  const value = numberFrom(number)
  const [story] = value
    ? await db
        .select()
        .from(stories)
        .where(and(eq(stories.projectId, access.project.id), eq(stories.number, value)))
    : []
  if (!story) throw notFound('There is no such story.')
  return story
}

/**
 * For a change: the story, after its project is locked, so that changes in one project happen one after the other.
 * The service still checks that the caller may make the change.
 */
export async function lockStory(tx: Transaction, me: Me, key: string, number: string): Promise<StoryAccess> {
  const access = await lockProject(tx, me, key, 'project.view')
  return { ...access, story: await findStory(tx, access, number) }
}

/** The role of a project member whose account still exists, or null. */
export async function memberRole(tx: Transaction, projectId: string, userId: string) {
  const [member] = await tx
    .select({ role: projectMembers.role })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId), isNull(users.deletedAt)))
  return member?.role ?? null
}

export const staleVersion = () =>
  new HttpError(409, 'version_conflict', 'This changed since you loaded it. Reload and try again.')

/** Call it after the change is committed. */
export function announceStory(
  bus: EventBus | undefined,
  { me }: Caller,
  { project, story }: Pick<StoryAccess, 'project' | 'story'>,
  action: string,
): void {
  bus?.publish({
    orgId: project.orgId,
    projectId: project.id,
    event: {
      type: 'story.changed',
      projectKey: project.key,
      storyNumber: story.number,
      action,
      actorId: me.user.id,
    },
  })
}
